use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::fsutil::atomic_write;

pub const SCHEMA_VERSION: u32 = 1;

/// App config per PLAN.md §3.8. Keys for LLM presets are NEVER stored here
/// (keychain only, Step 6).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LlmPreset {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub key_ref: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectRef {
    pub name: String,
    pub path: String,
    // Present on refs written since Step 4: lets prompt-history entries
    // click through to a project that is not currently open.
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub schema_version: u32,
    pub theme: String, // "dark" | "light" | "system"
    pub projects: Vec<ProjectRef>,
    pub default_root: Option<String>,
    pub active_preset_id: Option<String>,
    pub prompt_template_override: Option<String>,
    pub presets: Vec<LlmPreset>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            theme: "system".into(),
            projects: Vec::new(),
            default_root: None,
            active_preset_id: None,
            prompt_template_override: None,
            presets: Vec::new(),
        }
    }
}

pub fn load_from(path: &std::path::Path) -> Config {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(_) => Config::default(),
    }
}

pub fn save_to(path: &std::path::Path, config: &Config) -> AppResult<()> {
    let text = serde_json::to_string_pretty(config)?;
    atomic_write(path, &text)
}
