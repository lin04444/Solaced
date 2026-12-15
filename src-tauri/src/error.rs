use serde::Serialize;

/// Errors returned to the frontend. `kind` is stable and machine readable,
/// `message` is a short human readable explanation (no stack dumps).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub kind: &'static str,
    pub message: String,
}

impl AppError {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self { kind, message: message.into() }
    }
    pub fn not_found(what: impl Into<String>) -> Self {
        Self::new("notFound", what)
    }
    pub fn invalid(what: impl Into<String>) -> Self {
        Self::new("invalid", what)
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.kind, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        crate::log::error(&format!("database: {e}"));
        Self::new("database", "The library database reported an error.")
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        let kind = match e.kind() {
            std::io::ErrorKind::NotFound => "notFound",
            std::io::ErrorKind::PermissionDenied => "permission",
            _ => "io",
        };
        crate::log::warn(&format!("io: {e}"));
        Self::new(kind, e.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        Self::invalid(format!("Invalid data: {e}"))
    }
}

pub type AppResult<T> = Result<T, AppError>;
