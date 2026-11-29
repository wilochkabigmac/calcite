use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{Manager, State};
use uuid::Uuid;

use crate::config::{self, Config, ProjectRef};
use crate::error::{AppError, AppResult};
use crate::fsutil::atomic_write;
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
pub fn list_history(state: State<AppState>) -> AppResult<Vec<Value>> {
    let session = require_session(&state)?;
    let dir = session.root.join("history");
    let mut entries = Vec::new();
    if let Ok(read) = std::fs::read_dir(&dir) {
        for e in read.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) == Some("json") {
                if let Ok(text) = std::fs::read_to_string(&path) {
                    if let Ok(v) = serde_json::from_str::<Value>(&text) {
                        entries.push(v);
                    }
                }
            }
        }
    }
    entries.sort_by(|a, b| {
        let ka = a.get("createdAt").and_then(|v| v.as_str()).unwrap_or("");
        let kb = b.get("createdAt").and_then(|v| v.as_str()).unwrap_or("");
        kb.cmp(ka) // newest first
    });
    Ok(entries)
}

// ---------- uuid ----------

/// UUID v4 via the `uuid` crate (OS RNG, works on Linux and Windows).
fn uuid_v4() -> String {
    Uuid::new_v4().to_string()
}
