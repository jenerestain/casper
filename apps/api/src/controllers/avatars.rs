//! Public-by-capability avatar images. `<img>` cannot send `X-Api-Key`, so these two routes skip
//! the key middleware and require `?t=<avatar token>` instead (docs/protocol.md §8).

use axum::{
    extract::{
        Path, Query, State,
        rejection::{PathRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use uuid::Uuid;

use crate::{
    app::AppState,
    exceptions::{AppError, AppResult},
    middleware::api_key::keys_match,
    services::avatar_service::{self, PRESET_COUNT},
    validators::AvatarQuery,
};

fn bad_input<E>(_: E) -> AppError {
    AppError::bad_request("invalid_request", "Malformed avatar URL (id, v or t)")
}

fn check_token(s: &AppState, q: &AvatarQuery) -> AppResult<()> {
    match q.t.as_deref() {
        Some(t) if keys_match(t.as_bytes(), s.avatar_token.as_bytes()) => Ok(()),
        _ => Err(AppError::unauthorized(
            "invalid_avatar_token",
            "Missing or invalid avatar token",
        )),
    }
}

fn matches_etag(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',')
                .map(|t| t.trim().trim_start_matches("W/").trim_matches('"'))
                .any(|t| t == etag || t == "*")
        })
}

fn image_response(headers: &HeaderMap, png: Vec<u8>, etag: &str, cache: &'static str) -> Response {
    let mut h = HeaderMap::new();
    h.insert(header::ETAG, format!("\"{etag}\"").parse().expect("etag"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if matches_etag(headers, etag) {
        return (StatusCode::NOT_MODIFIED, h).into_response();
    }
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    (StatusCode::OK, h, png).into_response()
}

pub async fn show(
    State(s): State<AppState>,
    id: Result<Path<Uuid>, PathRejection>,
    q: Result<Query<AvatarQuery>, QueryRejection>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let (Path(id), Query(q)) = (id.map_err(bad_input)?, q.map_err(bad_input)?);
    check_token(&s, &q)?;
    let a = s
        .avatars
        .get(id)
        .await?
        .ok_or_else(|| AppError::not_found("avatar_not_found", "No picture"))?;
    // The URL carries the version, so a matching one can be cached for good; a stale/forged one must revalidate.
    let cache = if q.v == Some(a.version) {
        "private, max-age=31536000, immutable"
    } else {
        "private, no-cache"
    };
    Ok(image_response(&headers, a.png, &a.etag, cache))
}

pub async fn preset(
    State(s): State<AppState>,
    n: Result<Path<u8>, PathRejection>,
    q: Result<Query<AvatarQuery>, QueryRejection>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let (Path(n), Query(q)) = (n.map_err(bad_input)?, q.map_err(bad_input)?);
    check_token(&s, &q)?;
    if !(1..=PRESET_COUNT).contains(&n) {
        return Err(AppError::not_found("avatar_not_found", "No such preset"));
    }
    let png = avatar_service::preset_png(n);
    let etag = avatar_service::etag_of(&png);
    Ok(image_response(
        &headers,
        png,
        &etag,
        "private, max-age=86400",
    ))
}
