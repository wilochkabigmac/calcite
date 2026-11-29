use serde::{Deserialize, Serialize};

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetMeta {
    pub sheet_id: String,
    pub name: String,
    pub order: i32,
}

/// Strongly typed per PLAN.md §3.2. Sheet node/edge contents are passed
/// through as `serde_json::Value` — the TS side owns that schema (documented
/// in PLAN.md §6).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifest {
    pub schema_version: u32,
    pub project_id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub sheets: Vec<SheetMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMeta {
    pub manifest: ProjectManifest,
    pub path: String,
}

/// The currently open project session, managed by Tauri. All sheet/manifest
/// commands resolve paths through it — the frontend never passes paths for
/// writes (PLAN.md ground rule 6: the app never writes outside its projects).
#[derive(Debug, Clone)]
pub struct OpenProject {
    pub root: std::path::PathBuf,
}

impl OpenProject {
    pub fn manifest_path(&self) -> std::path::PathBuf {
        self.root.join("project.json")
    }
    pub fn sheet_path(&self, sheet_id: &str) -> std::path::PathBuf {
        self.root.join("sheets").join(format!("{sheet_id}.json"))
    }
    pub fn history_path(&self, prompt_id: &str) -> std::path::PathBuf {
        self.root.join("history").join(format!("{prompt_id}.json"))
    }
}

pub fn now_iso() -> String {
    // RFC 3339 timestamp without extra deps: fallback granularity is fine for
    // createdAt/updatedAt bookkeeping.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    chrono_compat(secs)
}

/// Minimal UTC ISO-8601 formatter (days since epoch -> Y-M-D), avoiding a
/// chrono dependency for this.
fn chrono_compat(secs: u64) -> String {
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let h = rem / 3600;
    let min = (rem % 3600) / 60;
    let s = rem % 60;
    // Civil-from-days algorithm (Howard Hinnant).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{s:02}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamps_are_iso() {
        let t = now_iso();
        assert_eq!(t.len(), 20);
        assert!(t.ends_with('Z'));
        assert_eq!(&t[4..5], "-");
    }
}
