//! Input validation. Each validator takes the raw, deserialised input and returns
//! a normalised value or an `AppError::validation` listing every failing field.

use std::collections::BTreeMap;

use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use crate::exceptions::AppError;

#[derive(Default)]
pub struct Errors(BTreeMap<&'static str, Vec<String>>);

impl Errors {
    pub fn add(&mut self, field: &'static str, msg: impl Into<String>) {
        self.0.entry(field).or_default().push(msg.into());
    }
    pub fn finish<T>(self, ok: T) -> Result<T, AppError> {
        if self.0.is_empty() {
            Ok(ok)
        } else {
            Err(AppError::validation(json!(self.0)))
        }
    }
}

fn has_control(s: &str) -> bool {
    s.chars().any(|c| c.is_control() && c != '\n')
}

// ---- rooms -----------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct CreateRoomInput {
    pub name: String,
    #[serde(default = "default_max")]
    pub max_players: i64,
    #[serde(default)]
    pub private: bool,
}
fn default_max() -> i64 {
    4
}

#[derive(Debug, PartialEq, Eq)]
pub struct CreateRoom {
    pub name: String,
    pub max_players: i16,
    pub private: bool,
}

pub fn create_room(i: CreateRoomInput) -> Result<CreateRoom, AppError> {
    let mut e = Errors::default();
    let name = i.name.trim().to_string();
    let len = name.chars().count();
    if len == 0 || len > 40 {
        e.add("name", "must be 1-40 characters");
    }
    if has_control(&name) {
        e.add("name", "must not contain control characters");
    }
    if !(2..=4).contains(&i.max_players) {
        e.add("max_players", "must be between 2 and 4");
    }
    e.finish(CreateRoom {
        name,
        max_players: i.max_players as i16,
        private: i.private,
    })
}

/// A host cannot kick themselves (they leave instead; the host role then passes on).
pub fn kick_target(actor: Uuid, target: Uuid) -> Result<(), AppError> {
    if actor == target {
        return Err(AppError::bad_request(
            "cannot_kick_self",
            "You cannot kick yourself; leave the room instead",
        ));
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct JoinByCodeInput {
    pub code: String,
}

pub fn room_code(raw: &str) -> Result<String, AppError> {
    let code = raw.trim().to_ascii_uppercase();
    let mut e = Errors::default();
    // 6 for public tables, 10 for private ones (not guessable by trying codes).
    if !matches!(code.len(), 6 | 10) || !code.chars().all(|c| c.is_ascii_alphanumeric()) {
        e.add("code", "must be 6 or 10 letters/digits");
    }
    e.finish(code)
}

// ---- chat ------------------------------------------------------------------

pub const CHAT_MAX: usize = 500;

pub fn chat_body(raw: &str) -> Result<String, AppError> {
    let body = raw.trim().to_string();
    let mut e = Errors::default();
    if body.is_empty() {
        e.add("body", "must not be empty");
    }
    if body.chars().count() > CHAT_MAX {
        e.add("body", format!("must be at most {CHAT_MAX} characters"));
    }
    if has_control(&body) {
        e.add("body", "must not contain control characters");
    }
    e.finish(body)
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    pub before: Option<i64>,
    pub limit: Option<i64>,
}
pub fn history_limit(l: Option<i64>) -> i64 {
    l.unwrap_or(50).clamp(1, 200)
}

// ---- profile ---------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct UpdateProfileInput {
    pub display_name: String,
}

pub fn display_name(raw: &str) -> Result<String, AppError> {
    let n = raw.trim().to_string();
    let mut e = Errors::default();
    let len = n.chars().count();
    if len == 0 || len > 32 {
        e.add("display_name", "must be 1-32 characters");
    }
    if has_control(&n) || n.contains('\n') {
        e.add("display_name", "must not contain control characters");
    }
    e.finish(n)
}

// ---- avatar ------------------------------------------------------------------

/// Largest accepted upload (the body limit on the route is a little above it).
pub const AVATAR_MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageKind {
    Png,
    Jpeg,
    Webp,
}

/// Validate an avatar upload by size and *magic bytes* (the client's Content-Type is never trusted).
pub fn avatar_upload(bytes: &[u8]) -> Result<ImageKind, AppError> {
    if bytes.is_empty() {
        let mut e = Errors::default();
        e.add("avatar", "no image was sent");
        return e.finish(ImageKind::Png);
    }
    if bytes.len() > AVATAR_MAX_BYTES {
        return Err(AppError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "avatar_too_large",
            "The picture must be at most 2 MB",
        ));
    }
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
    if bytes.starts_with(PNG) {
        Ok(ImageKind::Png)
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Ok(ImageKind::Jpeg)
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Ok(ImageKind::Webp)
    } else {
        Err(AppError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "avatar_unsupported_type",
            "Use a PNG, JPEG or WebP picture",
        ))
    }
}

#[derive(Debug, Deserialize)]
pub struct AvatarPresetInput {
    pub preset: i64,
}

pub fn avatar_preset(n: i64) -> Result<u8, AppError> {
    let mut e = Errors::default();
    if !(1..=i64::from(crate::services::avatar_service::PRESET_COUNT)).contains(&n) {
        e.add("preset", "unknown preset");
    }
    e.finish(n as u8)
}

#[derive(Debug, Deserialize)]
pub struct AvatarQuery {
    #[serde(default)]
    pub v: Option<i64>,
    #[serde(default)]
    pub t: Option<String>,
}

// ---- websocket payloads -----------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ResumePayload {
    pub room_id: Uuid,
    #[serde(default)]
    pub last_seq: Option<u64>,
    #[serde(default)]
    pub last_chat_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct ActionPayload {
    pub action_id: Uuid,
    pub action: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub struct ChatSendPayload {
    #[serde(default)]
    pub client_msg_id: Option<Uuid>,
    pub body: String,
}

/// Parse a WS payload into `T`, mapping serde failures to `bad_payload`.
pub fn payload<T: serde::de::DeserializeOwned>(v: serde_json::Value) -> Result<T, AppError> {
    serde_json::from_value(v).map_err(|e| AppError::bad_request("bad_payload", e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn room_rules() {
        let ok = create_room(CreateRoomInput {
            name: "  Table 1 ".into(),
            max_players: 3,
            private: false,
        })
        .unwrap();
        assert_eq!(
            ok,
            CreateRoom {
                name: "Table 1".into(),
                max_players: 3,
                private: false
            }
        );
        for bad in [1, 5, 0, -2] {
            assert!(
                create_room(CreateRoomInput {
                    name: "x".into(),
                    max_players: bad,
                    private: false,
                })
                .is_err()
            );
        }
        assert!(
            create_room(CreateRoomInput {
                name: "   ".into(),
                max_players: 2,
                private: false,
            })
            .is_err()
        );
        assert!(
            create_room(CreateRoomInput {
                name: "a".repeat(41),
                max_players: 2,
                private: false,
            })
            .is_err()
        );
        let err = create_room(CreateRoomInput {
            name: "".into(),
            max_players: 9,
            private: false,
        })
        .unwrap_err();
        let d = err.details.unwrap();
        assert!(d.get("name").is_some() && d.get("max_players").is_some());
    }

    #[test]
    fn private_flag_and_kick_target() {
        let r = create_room(CreateRoomInput {
            name: "x".into(),
            max_players: 2,
            private: true,
        })
        .unwrap();
        assert!(r.private);
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        assert!(kick_target(a, b).is_ok());
        assert_eq!(kick_target(a, a).unwrap_err().code, "cannot_kick_self");
    }

    #[test]
    fn codes() {
        assert_eq!(room_code(" ab3d9z ").unwrap(), "AB3D9Z");
        assert_eq!(room_code("abcdefgh23").unwrap(), "ABCDEFGH23");
        assert!(room_code("abc").is_err());
        assert!(room_code("abcdefgh2").is_err());
        assert!(room_code("abc-ef").is_err());
    }

    #[test]
    fn chat() {
        assert_eq!(chat_body("  hi  ").unwrap(), "hi");
        assert!(chat_body("   ").is_err());
        assert!(chat_body(&"x".repeat(501)).is_err());
        assert!(chat_body(&"x".repeat(500)).is_ok());
        assert!(chat_body("bad\u{0007}").is_err());
        assert_eq!(history_limit(None), 50);
        assert_eq!(history_limit(Some(9999)), 200);
        assert_eq!(history_limit(Some(-3)), 1);
    }

    #[test]
    fn avatar_magic_bytes_and_size() {
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend([0; 16]);
        assert_eq!(avatar_upload(&png).unwrap(), ImageKind::Png);
        assert_eq!(
            avatar_upload(&[0xFF, 0xD8, 0xFF, 0xE0, 0]).unwrap(),
            ImageKind::Jpeg
        );
        let mut webp = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        webp.extend([0; 8]);
        assert_eq!(avatar_upload(&webp).unwrap(), ImageKind::Webp);
        // GIF / SVG / HTML / text are not accepted, whatever the client claims
        for bad in [
            &b"GIF89a...."[..],
            b"<svg xmlns='x'/>",
            b"<html></html>",
            b"hello world",
            b"RIFF\0\0\0\0WAVEfmt ",
        ] {
            assert_eq!(
                avatar_upload(bad).unwrap_err().code,
                "avatar_unsupported_type"
            );
        }
        assert_eq!(avatar_upload(b"").unwrap_err().code, "validation_failed");
        let mut big = png.clone();
        big.resize(AVATAR_MAX_BYTES + 1, 0);
        let e = avatar_upload(&big).unwrap_err();
        assert_eq!(
            (e.status, e.code),
            (StatusCode::PAYLOAD_TOO_LARGE, "avatar_too_large")
        );
        big.truncate(AVATAR_MAX_BYTES);
        assert!(avatar_upload(&big).is_ok());
    }

    #[test]
    fn avatar_presets() {
        assert_eq!(avatar_preset(1).unwrap(), 1);
        assert_eq!(avatar_preset(8).unwrap(), 8);
        for bad in [0, 9, -1] {
            assert!(avatar_preset(bad).is_err());
        }
    }

    #[test]
    fn names_and_payloads() {
        assert!(display_name("").is_err());
        assert!(display_name(&"n".repeat(33)).is_err());
        assert_eq!(display_name(" Ana ").unwrap(), "Ana");
        let bad: Result<ActionPayload, _> = payload(serde_json::json!({"action": {}}));
        assert_eq!(bad.unwrap_err().code, "bad_payload");
        let ok: ActionPayload =
            payload(serde_json::json!({"action_id": Uuid::new_v4(), "action": {"type":"pass"}}))
                .unwrap();
        assert_eq!(ok.action["type"], "pass");
    }
}
