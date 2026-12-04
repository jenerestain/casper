//! `AuthUser` extractor: validates the Kratos session (cookie or bearer token),
//! lazily creates the app profile and hands the controller a [`Profile`].

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts},
};

use crate::{
    app::AppState, exceptions::AppError, models::Profile, services::auth_service::Identity,
};

pub struct AuthUser(pub Profile);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let h = |name| parts.headers.get(name).and_then(|v| v.to_str().ok());
        let identity = state
            .auth
            .whoami(h(header::COOKIE), h(header::AUTHORIZATION))
            .await?;
        Ok(AuthUser(state.profiles.ensure(&identity).await?))
    }
}

/// Like [`AuthUser`] but also exposes the Kratos identity (incl. session id).
pub struct AuthSession(pub Identity, pub Profile);

impl FromRequestParts<AppState> for AuthSession {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let h = |name| parts.headers.get(name).and_then(|v| v.to_str().ok());
        let identity = state
            .auth
            .whoami(h(header::COOKIE), h(header::AUTHORIZATION))
            .await?;
        let profile = state.profiles.ensure(&identity).await?;
        Ok(AuthSession(identity, profile))
    }
}
