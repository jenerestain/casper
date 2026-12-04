//! Session validation against Ory Kratos (`GET /sessions/whoami`), forwarding the
//! caller's cookie (browser) or bearer token (API clients).

use serde::Deserialize;
use uuid::Uuid;

use crate::exceptions::AppError;

#[derive(Debug, Clone)]
pub struct Identity {
    pub id: Uuid,
    /// Kratos session id (`whoami.id`), when Kratos reports one.
    pub session_id: Option<Uuid>,
    pub username: String,
    pub email: Option<String>,
}

#[derive(Deserialize)]
struct Whoami {
    #[serde(default)]
    id: Option<Uuid>,
    #[serde(default = "yes")]
    active: bool,
    identity: WhoamiIdentity,
}
fn yes() -> bool {
    true
}
#[derive(Deserialize)]
struct WhoamiIdentity {
    id: Uuid,
    #[serde(default)]
    traits: Traits,
}
#[derive(Deserialize, Default)]
struct Traits {
    email: Option<String>,
    username: Option<String>,
}

pub struct AuthService {
    http: reqwest::Client,
    kratos_url: String,
}

impl AuthService {
    pub fn new(kratos_url: String) -> Self {
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .expect("http client");
        Self { http, kratos_url }
    }

    pub async fn whoami(
        &self,
        cookie: Option<&str>,
        authorization: Option<&str>,
    ) -> Result<Identity, AppError> {
        if cookie.is_none() && authorization.is_none() {
            return Err(AppError::unauthorized("not_authenticated", "No session"));
        }
        let mut req = self
            .http
            .get(format!("{}/sessions/whoami", self.kratos_url))
            .header("Accept", "application/json");
        if let Some(c) = cookie {
            req = req.header("Cookie", c);
        }
        if let Some(a) = authorization {
            req = req.header("Authorization", a);
        }
        let resp = req.send().await.map_err(|e| {
            tracing::error!(error = %e, "kratos unreachable");
            AppError::unavailable("auth_unavailable", "Authentication service unavailable")
        })?;
        match resp.status().as_u16() {
            200 => {}
            401 | 403 => {
                return Err(AppError::unauthorized(
                    "session_invalid",
                    "Session missing or expired",
                ));
            }
            s => {
                tracing::error!(status = s, "unexpected kratos status");
                return Err(AppError::unavailable(
                    "auth_unavailable",
                    "Authentication service error",
                ));
            }
        }
        let who: Whoami = resp.json().await.map_err(AppError::internal)?;
        if !who.active {
            return Err(AppError::unauthorized(
                "session_invalid",
                "Session is not active",
            ));
        }
        parse_identity(who.identity).map(|i| Identity {
            session_id: who.id,
            ..i
        })
    }
}

fn parse_identity(i: WhoamiIdentity) -> Result<Identity, AppError> {
    let username = i
        .traits
        .username
        .clone()
        .or_else(|| {
            i.traits
                .email
                .as_ref()
                .and_then(|e| e.split('@').next().map(str::to_string))
        })
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| format!("player-{}", &i.id.to_string()[..8]));
    Ok(Identity {
        id: i.id,
        session_id: None,
        username,
        email: i.traits.email,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn username_fallbacks() {
        let id = Uuid::new_v4();
        let mk = |u: Option<&str>, e: Option<&str>| WhoamiIdentity {
            id,
            traits: Traits {
                email: e.map(Into::into),
                username: u.map(Into::into),
            },
        };
        assert_eq!(
            parse_identity(mk(Some("ana"), Some("a@x.io")))
                .unwrap()
                .username,
            "ana"
        );
        assert_eq!(
            parse_identity(mk(None, Some("bo@x.io"))).unwrap().username,
            "bo"
        );
        assert!(
            parse_identity(mk(None, None))
                .unwrap()
                .username
                .starts_with("player-")
        );
    }

    #[tokio::test]
    async fn no_credentials_is_unauthorized() {
        let svc = AuthService::new("http://127.0.0.1:1".into());
        let e = svc.whoami(None, None).await.unwrap_err();
        assert_eq!(e.code, "not_authenticated");
    }
}
