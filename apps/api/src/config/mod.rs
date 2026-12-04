//! Typed configuration, loaded once from environment variables (see `.env.example`).
//! No secret has a default: `API_KEY` and `DATABASE_URL` are mandatory.

use std::{net::SocketAddr, time::Duration};

#[derive(Debug, Clone)]
pub struct Config {
    pub bind_addr: SocketAddr,
    pub database_url: String,
    pub api_key: String,
    /// Internal URL of the Kratos *public* API (used for /sessions/whoami).
    pub kratos_public_url: String,
    /// Allowed `Origin` values for WebSocket upgrades. Empty = do not check.
    pub allowed_origins: Vec<String>,
    /// How long a disconnected player keeps their seat "warm" before being marked away.
    pub reconnect_grace: Duration,
    /// Total time (from disconnect) after which an away player forfeits.
    pub abandon_after: Duration,
    /// Optional per-turn limit: a seat that has not moved within this time is skipped
    /// (`rules::skip_turn`), even if it is still connected. `None` = off.
    pub turn_timeout: Option<Duration>,
    /// Server-initiated WebSocket ping interval.
    pub heartbeat_interval: Duration,
    /// Close a socket when nothing was received for this long.
    pub idle_timeout: Duration,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("missing required environment variable {0}")]
    Missing(&'static str),
    #[error("invalid value for {0}: {1}")]
    Invalid(&'static str, String),
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|k| std::env::var(k).ok())
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let req = |k: &'static str| {
            get(k)
                .filter(|v| !v.trim().is_empty())
                .ok_or(ConfigError::Missing(k))
        };
        let secs = |k: &'static str, default: u64| -> Result<Duration, ConfigError> {
            match get(k).filter(|v| !v.trim().is_empty()) {
                None => Ok(Duration::from_secs(default)),
                Some(v) => v
                    .trim()
                    .parse::<u64>()
                    .map(Duration::from_secs)
                    .map_err(|e| ConfigError::Invalid(k, e.to_string())),
            }
        };

        let api_key = req("API_KEY")?;
        if api_key.len() < 16 {
            return Err(ConfigError::Invalid(
                "API_KEY",
                "must be at least 16 characters".into(),
            ));
        }
        let bind = get("BIND_ADDR").unwrap_or_else(|| "0.0.0.0:3000".into());
        let bind_addr = bind.parse().map_err(|e: std::net::AddrParseError| {
            ConfigError::Invalid("BIND_ADDR", e.to_string())
        })?;
        let reconnect_grace = secs("RECONNECT_GRACE_SECS", 180)?;
        let abandon_after = secs("ABANDON_AFTER_SECS", 900)?;
        let turn_timeout = Some(secs("TURN_TIMEOUT_SECS", 0)?).filter(|d| !d.is_zero());
        if abandon_after < reconnect_grace {
            return Err(ConfigError::Invalid(
                "ABANDON_AFTER_SECS",
                "must be >= RECONNECT_GRACE_SECS".into(),
            ));
        }
        Ok(Self {
            bind_addr,
            database_url: req("DATABASE_URL")?,
            api_key,
            kratos_public_url: get("KRATOS_PUBLIC_URL")
                .unwrap_or_else(|| "http://kratos:4433".into())
                .trim_end_matches('/')
                .to_string(),
            allowed_origins: get("ALLOWED_ORIGINS")
                .unwrap_or_default()
                .split(',')
                .map(|s| s.trim().trim_end_matches('/').to_string())
                .filter(|s| !s.is_empty())
                .collect(),
            reconnect_grace,
            abandon_after,
            turn_timeout,
            heartbeat_interval: secs("HEARTBEAT_INTERVAL_SECS", 15)?,
            idle_timeout: secs("IDLE_TIMEOUT_SECS", 45)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k| m.get(k).cloned()
    }

    #[test]
    fn requires_secrets() {
        let err = Config::from_lookup(lookup(&[])).unwrap_err();
        assert_eq!(err, ConfigError::Missing("API_KEY"));
        let err = Config::from_lookup(lookup(&[("API_KEY", "0123456789abcdef")])).unwrap_err();
        assert_eq!(err, ConfigError::Missing("DATABASE_URL"));
    }

    #[test]
    fn rejects_short_key_and_bad_grace() {
        assert!(matches!(
            Config::from_lookup(lookup(&[("API_KEY", "short"), ("DATABASE_URL", "x")])),
            Err(ConfigError::Invalid("API_KEY", _))
        ));
        assert!(matches!(
            Config::from_lookup(lookup(&[
                ("API_KEY", "0123456789abcdef"),
                ("DATABASE_URL", "x"),
                ("RECONNECT_GRACE_SECS", "100"),
                ("ABANDON_AFTER_SECS", "10"),
            ])),
            Err(ConfigError::Invalid("ABANDON_AFTER_SECS", _))
        ));
    }

    #[test]
    fn defaults_and_origins() {
        let c = Config::from_lookup(lookup(&[
            ("API_KEY", "0123456789abcdef"),
            ("DATABASE_URL", "postgres://x"),
            ("ALLOWED_ORIGINS", "http://a.test/, http://b.test"),
            ("KRATOS_PUBLIC_URL", "http://k:4433/"),
        ]))
        .unwrap();
        assert_eq!(c.reconnect_grace.as_secs(), 180);
        assert_eq!(c.abandon_after.as_secs(), 900);
        assert_eq!(c.turn_timeout, None, "turn timeout is off by default");
        assert_eq!(c.allowed_origins, vec!["http://a.test", "http://b.test"]);
        assert_eq!(c.kratos_public_url, "http://k:4433");
    }

    #[test]
    fn turn_timeout_is_optional() {
        let with = |v: &str| {
            Config::from_lookup(lookup(&[
                ("API_KEY", "0123456789abcdef"),
                ("DATABASE_URL", "x"),
                ("TURN_TIMEOUT_SECS", v),
            ]))
            .unwrap()
            .turn_timeout
        };
        assert_eq!(with("90"), Some(Duration::from_secs(90)));
        assert_eq!(with("0"), None);
    }
}
