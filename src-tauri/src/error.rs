use serde::{Serialize, Serializer};

/// Single error type for all Tauri commands (PLAN.md §6: `Result<T, AppError>`).
#[derive(Debug)]
pub struct AppError(pub String);

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for AppError {}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        // Plain string: Tauri rejects the invoke promise with this value, so
        // the frontend's String(e) shows the real message (a struct here
        // rendered as "[object Object]" in the error bar).
        serializer.serialize_str(&self.0)
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError(format!("I/O error: {e}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError(format!("JSON error: {e}"))
    }
}

pub type AppResult<T> = Result<T, AppError>;
