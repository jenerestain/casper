use axum::{Json, extract::State};
use serde_json::{Value, json};

use crate::{
    app::AppState, exceptions::AppResult, middleware::auth::AuthUser,
    validators::UpdateProfileInput,
};

pub async fn show(AuthUser(p): AuthUser) -> Json<Value> {
    Json(json!({ "profile": p }))
}

pub async fn update(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Json(i): Json<UpdateProfileInput>,
) -> AppResult<Json<Value>> {
    let p = s
        .profiles
        .update_display_name(p.id, &i.display_name)
        .await?;
    Ok(Json(json!({ "profile": p })))
}
