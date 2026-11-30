use std::io::Read as _;
use std::path::PathBuf;

use base64::Engine as _;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{Manager, State};
use uuid::Uuid;

use crate::config::{self, Config, ProjectRef};
use crate::error::{AppError, AppResult};
use crate::fsutil::{atomic_write, atomic_write_bytes};
use crate::project::{now_iso, OpenProject, ProjectManifest, ProjectMeta, SCHEMA_VERSION};

pub struct AppState {
    pub project: Mutex<Option<OpenProject>>,
    pub config_path: Mutex<Option<PathBuf>>,
}

fn open_session(state: &State<AppState>, root: PathBuf) {
    *state.project.lock().unwrap() = Some(OpenProject { root });
}

fn require_session(state: &State<AppState>) -> AppResult<OpenProject> {
    state
        .project
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| AppError("No project is open.".into()))
}

fn config_path(state: &State<AppState>, app: &tauri::AppHandle) -> AppResult<PathBuf> {
    let mut guard = state.config_path.lock().unwrap();
    if guard.is_none() {
        let dir = app
            .path()
            .app_config_dir()
            .map_err(|e| AppError(format!("config dir: {e}")))?;
        std::fs::create_dir_all(&dir)?;
        *guard = Some(dir.join("config.json"));
    }
    Ok(guard.clone().unwrap())
}

fn load_config_at(path: &PathBuf) -> Config {
    config::load_from(path)
}

// ---------- config ----------

#[tauri::command]
pub fn load_config(state: State<AppState>, app: tauri::AppHandle) -> AppResult<Config> {
    Ok(load_config_at(&config_path(&state, &app)?))
}

#[tauri::command]
pub fn save_config(
    state: State<AppState>,
    app: tauri::AppHandle,
    config: Config,
) -> AppResult<()> {
    let path = config_path(&state, &app)?;
    config::save_to(&path, &config)
}

/// Default location for new projects: `<Documents>/Calcite` (PLAN.md §R).
#[tauri::command]
pub fn default_projects_root(app: tauri::AppHandle) -> AppResult<String> {
    let docs = app
        .path()
        .document_dir()
        .map_err(|e| AppError(format!("documents dir: {e}")))?;
    Ok(docs.join("Calcite").to_string_lossy().into_owned())
}

// ---------- projects ----------

#[tauri::command]
pub fn list_recent_projects(state: State<AppState>, app: tauri::AppHandle) -> AppResult<Vec<ProjectRef>> {
    Ok(load_config_at(&config_path(&state, &app)?).projects)
}

/// Generic existence probe (recent-projects "moved" state, PLAN.md Step 8).
#[tauri::command]
pub fn path_exists(path: String) -> AppResult<bool> {
    Ok(PathBuf::from(&path).exists())
}

#[tauri::command]
pub fn create_project(
    state: State<AppState>,
    root_path: String,
    name: String,
) -> AppResult<ProjectMeta> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError("Project name must not be empty.".into()));
    }
    if name.contains('/') || name.contains('\\') {
        return Err(AppError("Project name must not contain path separators.".into()));
    }
    let root = PathBuf::from(&root_path).join(&name);
    if root.exists() {
        return Err(AppError(format!("A folder named '{name}' already exists there.")));
    }
    std::fs::create_dir_all(root.join("sheets"))?;
    std::fs::create_dir_all(root.join("assets"))?;
    std::fs::create_dir_all(root.join("history"))?;

    let sheet_id = uuid_v4();
    let now = now_iso();
    let manifest = ProjectManifest {
        schema_version: SCHEMA_VERSION,
        project_id: uuid_v4(),
        name: name.clone(),
        created_at: now.clone(),
        updated_at: now,
        sheets: vec![crate::project::SheetMeta {
            sheet_id: sheet_id.clone(),
            name: "Main".into(),
            order: 0,
        }],
    };
    let manifest_json = serde_json::to_string_pretty(&manifest)?;
    atomic_write(&root.join("project.json"), &manifest_json)?;

    // Seed the initial sheet so the project is immediately loadable.
    let sheet = json!({
        "schemaVersion": SCHEMA_VERSION,
        "sheetId": sheet_id,
        "projectId": manifest.project_id,
        "name": "Main",
        "viewport": { "x": 0, "y": 0, "zoom": 1 },
        "nodes": [],
        "edges": []
    });
    atomic_write(
        &root.join("sheets").join(format!("{sheet_id}.json")),
        &serde_json::to_string_pretty(&sheet)?,
    )?;

    open_session(&state, root.clone());
    Ok(ProjectMeta { manifest, path: root.to_string_lossy().into_owned() })
}

/// Opens a project, runs the (currently no-op) migration step, and starts a
/// session. `session: true` only means "validate + remember the path".
#[tauri::command]
pub fn open_project(state: State<AppState>, path: String) -> AppResult<ProjectMeta> {
    let root = PathBuf::from(&path);
    let manifest_path = root.join("project.json");
    if !manifest_path.exists() {
        return Err(AppError(format!(
            "'{path}' is not a Calcite project (no project.json)."
        )));
    }
    let text = std::fs::read_to_string(&manifest_path)?;
    let mut manifest: ProjectManifest = serde_json::from_str(&text)
        .map_err(|e| AppError(format!("Corrupt project.json: {e}")))?;
    if manifest.schema_version < SCHEMA_VERSION {
        // Migration hook for future schema versions (PLAN.md §3.1).
        manifest.schema_version = SCHEMA_VERSION;
        atomic_write(&manifest_path, &serde_json::to_string_pretty(&manifest)?)?;
    } else if manifest.schema_version > SCHEMA_VERSION {
        return Err(AppError(format!(
            "This project was created by a newer version of Calcite (schema {}).",
            manifest.schema_version
        )));
    }
    open_session(&state, root.clone());
    Ok(ProjectMeta { manifest, path })
}

#[tauri::command]
pub fn save_manifest(state: State<AppState>, manifest: ProjectManifest) -> AppResult<()> {
    let session = require_session(&state)?;
    let mut manifest = manifest;
    manifest.updated_at = now_iso();
    atomic_write(
        &session.manifest_path(),
        &serde_json::to_string_pretty(&manifest)?,
    )
}

// ---------- sheets ----------

#[tauri::command]
pub fn load_sheet(state: State<AppState>, sheet_id: String) -> AppResult<Value> {
    let session = require_session(&state)?;
    let path = session.sheet_path(&sheet_id);
    match std::fs::read_to_string(&path) {
        Ok(text) => {
            let sheet: Value = serde_json::from_str(&text)
                .map_err(|e| AppError(format!("Corrupt sheet file: {e}")))?;
            Ok(sheet)
        }
        // A manifest-listed sheet with no file (e.g. crash between manifest
        // and sheet writes) recovers as an empty sheet instead of erroring.
        Err(_) => Ok(serde_json::json!({
            "schemaVersion": SCHEMA_VERSION,
            "sheetId": sheet_id,
            "projectId": "",
            "name": "",
            "viewport": { "x": 0, "y": 0, "zoom": 1 },
            "nodes": [],
            "edges": []
        })),
    }
}

#[tauri::command]
pub fn save_sheet(state: State<AppState>, sheet_id: String, sheet: Value) -> AppResult<()> {
    let session = require_session(&state)?;
    atomic_write(
        &session.sheet_path(&sheet_id),
        &serde_json::to_string_pretty(&sheet)?,
    )
}

// ---------- prompt history (Step 3 / Step 4) ----------

/// File-name guess from a path/url (no schema knowledge: passthrough JSON).
fn file_name_of(source: &str) -> String {
    source
        .trim_end_matches('/')
        .rsplit(|c| c == '/' || c == '\\')
        .next()
        .unwrap_or(source)
        .split('?')
        .next()
        .unwrap_or(source)
        .to_string()
}

/// Sanitized asset file name: `a3f9-name.gif` (uuid short prefix + name).
fn asset_file_name(name: &str) -> String {
    let prefix: String = Uuid::new_v4().simple().to_string().chars().take(4).collect();
    let safe: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    format!("{prefix}-{safe}")
}

/// MIME guess by extension (assets keep their extension on localize).
fn mime_for_name(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "txt" | "md" | "markdown" => "text/plain; charset=utf-8",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

/// MIME from a Content-Type header value ("image/gif; charset=binary").
fn mime_from_content_type(ct: &str) -> String {
    ct.split(';').next().unwrap_or("").trim().to_string()
}

/// Extension from a MIME type (for download_attachment's inferred name).
fn ext_from_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => ".png",
        "image/jpeg" => ".jpg",
        "image/gif" => ".gif",
        "image/webp" => ".webp",
        "image/svg+xml" => ".svg",
        "image/bmp" => ".bmp",
        "image/avif" => ".avif",
        "text/plain" => ".txt",
        "application/pdf" => ".pdf",
        _ => "",
    }
}

fn assets_dir(session: &OpenProject) -> std::path::PathBuf {
    session.root.join("assets")
}

/// Persist an attachment file into assets/ and return its asset file name.
fn write_asset(session: &OpenProject, name: &str, bytes: &[u8]) -> AppResult<String> {
    let dir = assets_dir(session);
    std::fs::create_dir_all(&dir)?;
    let file_name = asset_file_name(name);
    atomic_write_bytes(&dir.join(&file_name), bytes)?;
    Ok(file_name)
}

#[tauri::command]
pub async fn localize_attachment(
    state: State<'_, AppState>,
    attachment: Value,
) -> AppResult<Value> {
    let session = require_session(&state)?;
    let source = attachment
        .get("source")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mut updated = attachment.clone();
    match source {
        "path" => {
            let path = attachment
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or_else(|| AppError("Attachment has no path.".into()))?;
            let bytes = std::fs::read(path)
                .map_err(|e| AppError(format!("Could not read {path}: {e}")))?;
            let name = file_name_of(path);
            let asset_file = write_asset(&session, &name, &bytes)?;
            updated["source"] = json!("asset");
            updated["assetFile"] = json!(asset_file);
            updated["state"] = json!("asset");
            Ok(updated)
        }
        // URL sources download through the same reqwest path as
        // download_attachment (no CORS in the webview; Rust fetches).
        _ => download_to_asset(&session, attachment).await,
    }
}

/// Fetch a URL attachment and persist it as an asset (shared by
/// download_attachment and localize_attachment for url sources).
async fn download_to_asset(session: &OpenProject, attachment: Value) -> AppResult<Value> {
    let url = attachment
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError("Attachment has no url.".into()))?
        .to_string();

    let response = reqwest::get(&url)
        .await
        .map_err(|e| AppError(format!("Download failed: {e}")))?;
    if !response.status().is_success() {
        return Err(AppError(format!("Download failed: HTTP {}", response.status())));
    }
    let mime = mime_from_content_type(
        response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or(""),
    );
    let bytes = response
        .bytes()
        .await
        .map_err(|e| AppError(format!("Download failed: {e}")))?;

    // Name: keep the url's file name; infer/patch the extension from the
    // content type when it has none. originUrl is kept on the attachment.
    let mut name = file_name_of(&url);
    if !name.contains('.') {
        name.push_str(ext_from_mime(&mime));
    }
    let asset_file = write_asset(&session, &name, &bytes)?;

    let mut updated = attachment.clone();
    updated["source"] = json!("asset");
    updated["assetFile"] = json!(asset_file);
    updated["state"] = json!("asset");
    Ok(updated)
}

#[tauri::command]
pub async fn download_attachment(
    state: State<'_, AppState>,
    attachment: Value,
) -> AppResult<Value> {
    let session = require_session(&state)?;
    download_to_asset(&session, attachment).await
}

/// Persist a pasted/clipboard image (base64 from the webview) into assets/.
#[tauri::command]
pub fn save_image_asset(
    state: State<AppState>,
    name: String,
    base64_data: String,
) -> AppResult<Value> {
    let session = require_session(&state)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&base64_data)
        .map_err(|e| AppError(format!("Bad image data: {e}")))?;
    let asset_file = write_asset(&session, &name, &bytes)?;
    Ok(json!({ "assetFile": asset_file, "state": "asset" }))
}

// ---------- secrets (Step 6) ----------

// LLM API keys live ONLY in the OS keychain (service "calcite", account =
// preset id) — never in config.json. An unavailable keychain surfaces as an
// explicit error; there is no plaintext fallback.

#[tauri::command]
pub fn store_secret(preset_id: String, key: String) -> AppResult<()> {
    let entry = keyring::Entry::new("calcite", &preset_id)
        .map_err(|e| AppError(format!("Keychain unavailable: {e}")))?;
    entry
        .set_password(&key)
        .map_err(|e| AppError(format!("Could not store key: {e}")))
}

#[tauri::command]
pub fn get_secret(preset_id: String) -> AppResult<Option<String>> {
    let entry = keyring::Entry::new("calcite", &preset_id)
        .map_err(|e| AppError(format!("Keychain unavailable: {e}")))?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError(format!("Could not read key: {e}"))),
    }
}

#[tauri::command]
pub fn delete_secret(preset_id: String) -> AppResult<()> {
    let entry = keyring::Entry::new("calcite", &preset_id)
        .map_err(|e| AppError(format!("Keychain unavailable: {e}")))?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError(format!("Could not delete key: {e}"))),
    }
}

// ---------- secrets end ----------

#[tauri::command]
pub fn read_attachment_bytes(
    state: State<AppState>,
    path: Option<String>,
    asset_file: Option<String>,
) -> AppResult<Value> {
    let session = require_session(&state)?;
    let full = match (path, asset_file) {
        (Some(p), _) => std::path::PathBuf::from(&p),
        (None, Some(f)) => assets_dir(&session).join(f),
        _ => return Err(AppError("No file given.".into())),
    };
    let bytes = std::fs::read(&full)
        .map_err(|e| AppError(format!("Could not read {}: {e}", full.display())))?;
    let name = full
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    Ok(json!({
        "base64": base64::engine::general_purpose::STANDARD.encode(&bytes),
        "mime": mime_for_name(&name),
    }))
}

#[tauri::command]
pub fn read_text_file_preview(path: String) -> AppResult<Value> {
    const MAX: u64 = 20_000;
    let f = std::fs::File::open(&path)
        .map_err(|e| AppError(format!("Could not read {path}: {e}")))?;
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = Vec::new();
    std::io::Read::take(f, MAX)
        .read_to_end(&mut buf)
        .map_err(|e| AppError(format!("Read failed: {e}")))?;
    let text = String::from_utf8_lossy(&buf).to_string();
    Ok(json!({ "text": text, "truncated": len > MAX }))
}

/// Show the file in the platform file manager (Linux: open the parent
/// folder; Windows: explorer /select). Uses the opener plugin.
#[tauri::command]
pub fn reveal_in_file_manager(path: String) -> AppResult<()> {
    tauri_plugin_opener::reveal_item_in_dir(&path)
        .map_err(|e| AppError(format!("Reveal failed: {e}")))
}

/// Open a file with the platform default application; URLs open in the
/// browser (the opener plugin routes both).
#[tauri::command]
pub fn open_path_external(path: String) -> AppResult<()> {
    if path.starts_with("http://") || path.starts_with("https://") {
        return tauri_plugin_opener::open_url(path, None::<&str>)
            .map_err(|e| AppError(format!("Open failed: {e}")));
    }
    // Linux: the opener plugin (via the `open` crate) tries xdg-open first
    // and gives up when it exits non-zero — which it does for every file
    // type without a registered handler (.json, .zip, …). `gio open`
    // resolves associations through GIO (mime parent types included) and
    // exits promptly with an accurate status; xdg-open stays as the
    // detached fallback for systems without gio. Windows keeps the plugin
    // (explorer `start` opens any registered extension).
    #[cfg(target_os = "linux")]
    {
        match std::process::Command::new("gio").arg("open").arg(&path).status() {
            Ok(st) if st.success() => return Ok(()),
            Ok(_) | Err(_) => {}
        }
        std::process::Command::new("xdg-open").arg(&path).spawn()
            .map_err(|e| AppError(format!("Could not open {path}: {e}")))?;
        return Ok(());
    }
    #[cfg(not(target_os = "linux"))]
    {
        tauri_plugin_opener::open_path(path, None::<&str>)
            .map_err(|e| AppError(format!("Open failed: {e}")))
    }
}

// ---------- prompt history (Step 3 / Step 4) ----------

#[tauri::command]
pub fn save_history(
    state: State<AppState>,
    entry: Value,
    prompt_id: String,
) -> AppResult<()> {
    let session = require_session(&state)?;
    let path = session.history_path(&prompt_id);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    atomic_write(&path, &serde_json::to_string_pretty(&entry)?)
}

#[tauri::command]
pub fn list_history(state: State<AppState>) -> AppResult<Value> {
    let session = require_session(&state)?;
    let dir = session.root.join("history");
    let mut entries = Vec::new();
    let mut corrupt: Vec<String> = Vec::new();
    if let Ok(read) = std::fs::read_dir(&dir) {
        for e in read.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) == Some("json") {
                match std::fs::read_to_string(&path)
                    .ok()
                    .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                {
                    Some(v) => entries.push(v),
                    // Surface instead of silently swallowing (PLAN.md Step 8).
                    None => corrupt.push(
                        path.file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("?")
                            .to_string(),
                    ),
                }
            }
        }
    }
    entries.sort_by(|a, b| {
        let ka = a.get("createdAt").and_then(|v| v.as_str()).unwrap_or("");
        let kb = b.get("createdAt").and_then(|v| v.as_str()).unwrap_or("");
        kb.cmp(ka) // newest first
    });
    Ok(serde_json::json!({ "entries": entries, "corrupt": corrupt }))
}

// ---------- uuid ----------

/// UUID v4 via the `uuid` crate (OS RNG, works on Linux and Windows).
fn uuid_v4() -> String {
    Uuid::new_v4().to_string()
}
