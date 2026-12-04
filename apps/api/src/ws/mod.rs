//! WebSocket layer: `protocol` (wire types), `hub` (channels/rooms registry),
//! `session` (per-connection loop + handlers), `ratelimit` (token buckets),
//! `dispatcher` (event bus → sockets), `presence` (connect/disconnect grace timers).

pub mod dispatcher;
pub mod hub;
pub mod presence;
pub mod protocol;
pub mod ratelimit;
pub mod session;
pub mod ticket;

use axum::{
    Json,
    extract::{Query, State, WebSocketUpgrade},
    http::{HeaderMap, header},
    response::Response,
};
use serde_json::{Value, json};

use crate::{app::AppState, exceptions::AppError, middleware::auth::AuthSession};

/// `POST /api/ws/ticket` — API key (middleware) + valid Kratos session → single-use ticket.
pub async fn issue_ticket(
    State(state): State<AppState>,
    AuthSession(identity, _): AuthSession,
) -> Result<Json<Value>, AppError> {
    let ticket = state
        .tickets
        .issue(identity.id, identity.session_id)
        .ok_or_else(|| {
            AppError::new(
                axum::http::StatusCode::TOO_MANY_REQUESTS,
                "too_many_tickets",
                "Too many outstanding WebSocket tickets",
            )
        })?;
    Ok(Json(
        json!({ "ticket": ticket, "expires_in": ticket::TICKET_TTL.as_secs() }),
    ))
}

#[derive(serde::Deserialize)]
pub struct UpgradeQuery {
    ticket: Option<String>,
}

/// `GET /api/ws?ticket=<t>` — no API key (browsers cannot send headers on a WebSocket and a key in
/// the URL would leak into logs). Checks Origin, consumes the ticket, re-validates the Kratos
/// session on the upgrade request (cookie) against the ticket binding, then upgrades.
pub async fn upgrade(
    State(state): State<AppState>,
    Query(q): Query<UpgradeQuery>,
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
    // Consumed even if a later check fails: a ticket never gets a second try.
    let bound = q
        .ticket
        .as_deref()
        .and_then(|t| state.tickets.consume(t))
        .ok_or_else(|| {
            AppError::unauthorized("invalid_ticket", "Missing, expired or already used ticket")
        })?;
    let h = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let identity = state
        .auth
        .whoami(h(header::COOKIE), h(header::AUTHORIZATION))
        .await?;
    if identity.id != bound.identity
        || (bound.session.is_some() && identity.session_id != bound.session)
    {
        return Err(AppError::unauthorized(
            "invalid_ticket",
            "Ticket does not belong to this session",
        ));
    }
    let profile = state.profiles.ensure(&identity).await?;
    // Kept to re-validate the Kratos session on `room.resume` (a revoked session must not
    // keep a long-lived socket alive forever).
    let creds = session::Credentials {
        cookie: headers
            .get(header::COOKIE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string),
        authorization: headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string),
    };
    Ok(ws
        .max_message_size(64 * 1024)
        .on_upgrade(move |socket| session::run(state, socket, profile, creds)))
}
