use axum::{
    Json,
    body::Bytes,
    extract::{State, rejection::BytesRejection},
    http::StatusCode,
};
use serde_json::{Value, json};

use crate::{
    app::AppState,
    exceptions::{AppError, AppResult},
    middleware::auth::AuthUser,
    validators::{self, AvatarPresetInput, UpdateProfileInput},
};

/// `avatar_token` is the capability for `<img src="/api/avatars/{id}?v=…&t=…">` (docs/protocol.md §8).
fn body(state: &AppState, profile: &crate::models::Profile) -> Json<Value> {
    Json(json!({ "profile": profile, "avatar_token": &*state.avatar_token }))
}

pub async fn show(State(s): State<AppState>, AuthUser(p): AuthUser) -> Json<Value> {
    body(&s, &p)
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
    Ok(body(&s, &p))
}

/// `PUT /api/me/avatar`: the raw image as the request body (png/jpeg/webp, ≤ 2 MB).
/// Only ever touches the caller's own profile: there is no id in the path.
pub async fn upload_avatar(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    bytes: Result<Bytes, BytesRejection>,
) -> AppResult<Json<Value>> {
    let bytes = bytes.map_err(|_| {
        AppError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "avatar_too_large",
            "The picture must be at most 2 MB",
        )
    })?;
    let kind = validators::avatar_upload(&bytes)?;
    let p = s.avatars.set_upload(p.id, &bytes, kind).await?;
    Ok(body(&s, &p))
}

pub async fn choose_preset(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
    Json(i): Json<AvatarPresetInput>,
) -> AppResult<Json<Value>> {
    let n = validators::avatar_preset(i.preset)?;
    let p = s.avatars.set_preset(p.id, n).await?;
    Ok(body(&s, &p))
}

pub async fn remove_avatar(
    State(s): State<AppState>,
    AuthUser(p): AuthUser,
) -> AppResult<Json<Value>> {
    let p = s.avatars.remove(p.id).await?;
    Ok(body(&s, &p))
}
