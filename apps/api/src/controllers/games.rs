use axum::{
    Json,
    extract::{Path, State},
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{app::AppState, exceptions::AppResult, middleware::auth::AuthUser};

/// REST fallback for the current game state (same payload as WS `game.state`).
pub async fn show(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    s.rooms.ensure_member(id, p.id).await?;
    let game = s
        .games
        .current(id)
        .await?
        .map(|u| u.payload_for(s.games.engine().as_ref(), p.id));
    Ok(Json(json!({ "game": game })))
}

pub async fn resign(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    s.rooms.ensure_member(id, p.id).await?;
    s.games.forfeit(id, p.id).await?;
    Ok(Json(json!({ "ok": true })))
}
