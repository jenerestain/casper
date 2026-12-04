//! WebSocket layer: `protocol` (wire types), `hub` (channels/rooms registry),
//! `session` (per-connection loop + handlers), `dispatcher` (event bus → sockets),
//! `presence` (connect/disconnect grace timers).

pub mod dispatcher;
pub mod hub;
pub mod presence;
pub mod protocol;
pub mod session;

use axum::{
    extract::{State, WebSocketUpgrade},
    http::{HeaderMap, header},
    response::Response,
};

use crate::{app::AppState, exceptions::AppError, middleware::auth::AuthUser};

/// `GET /api/ws` — API key already checked by middleware; authenticate via Kratos, then upgrade.
pub async fn upgrade(
    State(state): State<AppState>,
    AuthUser(profile): AuthUser,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, AppError> {
    if !state.config.allowed_origins.is_empty() {
        let origin = headers
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            .map(|o| o.trim_end_matches('/'));
        if let Some(o) = origin
            && !state.config.allowed_origins.iter().any(|a| a == o)
        {
            return Err(AppError::forbidden(
                "origin_not_allowed",
                "Origin not allowed",
            ));
        }
    }
    Ok(ws
        .max_message_size(64 * 1024)
        .on_upgrade(move |socket| session::run(state, socket, profile)))
}
