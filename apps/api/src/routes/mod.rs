//! Route table (AdonisJS `start/routes.ts`). Path prefix `/api` is part of the
//! app so nginx can proxy without rewriting.

use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware::from_fn_with_state,
    routing::{get, post},
};
use tower_http::trace::TraceLayer;

use crate::{
    app::AppState,
    controllers::{chat, games, health, me, rooms},
    middleware::api_key::require_api_key,
    ws,
};

pub fn build(state: AppState) -> Router {
    let api = Router::new()
        .route("/health", get(health::show))
        .route("/me", get(me::show).patch(me::update))
        .route("/rooms", get(rooms::index).post(rooms::create))
        .route("/rooms/join", post(rooms::join_by_code))
        .route("/rooms/{id}", get(rooms::show))
        .route("/rooms/{id}/join", post(rooms::join))
        .route("/rooms/{id}/leave", post(rooms::leave))
        .route("/rooms/{id}/start", post(rooms::start))
        .route("/rooms/{id}/resign", post(games::resign))
        .route("/rooms/{id}/game", get(games::show))
        .route("/rooms/{id}/chat", get(chat::index))
        .route("/ws", get(ws::upgrade))
        .layer(from_fn_with_state(state.clone(), require_api_key))
        .layer(DefaultBodyLimit::max(64 * 1024));
    Router::new()
        .nest("/api", api)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
