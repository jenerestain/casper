//! Route table (AdonisJS `start/routes.ts`). Path prefix `/api` is part of the
//! app so nginx can proxy without rewriting.

use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware::from_fn_with_state,
    routing::{delete, get, post, put},
};
use tower_http::trace::{DefaultOnResponse, TraceLayer};
use tracing::Level;

use crate::{
    app::AppState,
    controllers::{avatars, chat, games, health, me, rooms},
    exceptions::AppError,
    middleware::api_key::require_api_key,
    validators, ws,
};

pub fn build(state: AppState) -> Router {
    let api = Router::new()
        .route("/health", get(health::show))
        .route("/me", get(me::show).patch(me::update))
        .route(
            "/me/avatar",
            put(me::upload_avatar)
                .delete(me::remove_avatar)
                // a little above the validated limit so the validator can answer in JSON
                .layer(DefaultBodyLimit::max(
                    validators::AVATAR_MAX_BYTES + 64 * 1024,
                )),
        )
        .route("/me/avatar/preset", post(me::choose_preset))
        .route("/avatars/presets/{n}", get(avatars::preset))
        .route("/avatars/{id}", get(avatars::show))
        .route("/rooms", get(rooms::index).post(rooms::create))
        .route("/rooms/join", post(rooms::join_by_code))
        .route("/rooms/{id}", get(rooms::show))
        .route("/rooms/{id}/join", post(rooms::join))
        .route("/rooms/{id}/leave", post(rooms::leave))
        .route("/rooms/{id}/members/{user_id}", delete(rooms::kick))
        .route("/rooms/{id}/start", post(rooms::start))
        .route("/rooms/{id}/resign", post(games::resign))
        .route("/rooms/{id}/game", get(games::show))
        .route("/rooms/{id}/chat", get(chat::index))
        .route("/ws/ticket", post(ws::issue_ticket))
        .route("/ws", get(ws::upgrade))
        .layer(from_fn_with_state(state.clone(), require_api_key))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .fallback(|| async { AppError::not_found("route_not_found", "API route not found") });
    Router::new()
        .nest("/api", api)
        // Log method + path only: the query string carries the WebSocket `?ticket=`.
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|req: &axum::http::Request<_>| {
                    tracing::info_span!("request", method = %req.method(), path = %req.uri().path())
                })
                .on_response(DefaultOnResponse::new().level(Level::INFO)),
        )
        .with_state(state)
}
