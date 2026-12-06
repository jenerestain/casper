use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    app::AppState,
    exceptions::AppResult,
    middleware::auth::AuthUser,
    validators::{self, CreateRoomInput, JoinByCodeInput},
};

#[derive(Deserialize)]
pub struct ListQuery {
    status: Option<String>,
}

pub async fn index(
    State(s): State<AppState>,
    _u: AuthUser,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Value>> {
    let rooms = s.rooms.list(q.status.as_deref().unwrap_or("lobby")).await?;
    Ok(Json(json!({ "rooms": rooms })))
}

pub async fn create(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Json(i): Json<CreateRoomInput>,
) -> AppResult<(StatusCode, Json<Value>)> {
    let input = validators::create_room(i)?;
    let room = s.rooms.create(p.id, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "room": room }))))
}

pub async fn show(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    Ok(Json(json!({ "room": s.rooms.detail_for(id, p.id).await? })))
}

pub async fn join(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    let room = s.rooms.join(p.id, id).await?;
    crate::ws::presence::on_disconnect_if_offline(&s, id, p.id);
    Ok(Json(json!({ "room": room })))
}

pub async fn join_by_code(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Json(i): Json<JoinByCodeInput>,
) -> AppResult<Json<Value>> {
    let room = s.rooms.join_by_code(p.id, &i.code).await?;
    crate::ws::presence::on_disconnect_if_offline(&s, room.room.id, p.id);
    Ok(Json(json!({ "room": room })))
}

pub async fn leave(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    s.rooms.leave(p.id, id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn kick(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path((id, target)): Path<(Uuid, Uuid)>,
) -> AppResult<Json<Value>> {
    s.rooms.kick(p.id, id, target).await?;
    Ok(Json(json!({ "room": s.rooms.detail_for(id, p.id).await? })))
}

pub async fn start(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Value>> {
    s.games.start(id, p.id).await?;
    Ok(Json(json!({ "room": s.rooms.detail_for(id, p.id).await? })))
}
