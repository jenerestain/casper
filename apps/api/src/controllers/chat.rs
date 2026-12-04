use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    app::AppState, exceptions::AppResult, middleware::auth::AuthUser, validators::HistoryQuery,
};

pub async fn index(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Path(id): Path<Uuid>,
    Query(q): Query<HistoryQuery>,
) -> AppResult<Json<Value>> {
    let messages = s.chat.history(id, p.id, q.before, q.limit).await?;
    Ok(Json(json!({ "messages": messages })))
}
