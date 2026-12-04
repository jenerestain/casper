//! Every `/api` request must carry the shared API key (`X-Api-Key`), except the
//! health probe. The key is only ever accepted in the `X-Api-Key` header, never in a URL.
//! WebSocket upgrades from browsers cannot set headers, so `/api/ws` is exempt here and is
//! gated by a single-use ticket instead (`POST /api/ws/ticket` requires the key + a session).

use axum::{
    extract::{Request, State},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::{app::AppState, exceptions::AppError};

/// Constant-time comparison (length is not secret).
pub fn keys_match(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub async fn require_api_key(State(state): State<AppState>, req: Request, next: Next) -> Response {
    // Inside the nested `/api` router the prefix is already stripped.
    let path = req.uri().path();
    // Avatars are loaded by <img>, which cannot send headers: they carry their own capability token
    // (`?t=`, checked by the controller) instead of `X-Api-Key`. GET only.
    if path == "/health"
        || (path == "/ws" && req.method() == axum::http::Method::GET)
        || (path.starts_with("/avatars/") && req.method() == axum::http::Method::GET)
    {
        return next.run(req).await;
    }
    let from_header = req.headers().get("x-api-key").and_then(|v| v.to_str().ok());
    match from_header {
        Some(k) if keys_match(k.as_bytes(), state.config.api_key.as_bytes()) => next.run(req).await,
        _ => {
            AppError::unauthorized("invalid_api_key", "Missing or invalid API key").into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compare() {
        assert!(keys_match(b"abc", b"abc"));
        assert!(!keys_match(b"abc", b"abd"));
        assert!(!keys_match(b"abc", b"abcd"));
        assert!(!keys_match(b"", b"x"));
    }
}
