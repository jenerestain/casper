//! Wire format. Every frame is a JSON text message `{ "v": 1, "type", "seq", "payload" }`.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::exceptions::AppError;

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize)]
pub struct ServerMsg {
    pub v: u32,
    #[serde(rename = "type")]
    pub kind: String,
    /// Room event counter for room-scoped events, `0` for connection-scoped ones.
    pub seq: u64,
    pub payload: Value,
}

impl ServerMsg {
    pub fn new(kind: &str, seq: u64, payload: Value) -> Self {
        Self {
            v: PROTOCOL_VERSION,
            kind: kind.to_string(),
            seq,
            payload,
        }
    }
    pub fn error(reply_to: u64, e: &AppError) -> Self {
        let mut p = json!({ "reply_to": reply_to, "code": e.code, "message": e.message });
        if let Some(d) = &e.details {
            p["details"] = d.clone();
        }
        Self::new("error", 0, p)
    }
    pub fn ack(reply_to: u64, mut extra: Value) -> Self {
        extra["reply_to"] = json!(reply_to);
        Self::new("ack", 0, extra)
    }
}

#[derive(Debug, Deserialize)]
pub struct ClientEnvelope {
    #[serde(default = "one")]
    pub v: u32,
    #[serde(rename = "type")]
    pub kind: String,
    /// Client-chosen correlation counter, echoed as `reply_to` in `ack`/`error`.
    #[serde(default)]
    pub seq: u64,
    #[serde(default)]
    pub payload: Value,
}
fn one() -> u32 {
    PROTOCOL_VERSION
}

pub fn parse_client(text: &str) -> Result<ClientEnvelope, AppError> {
    let env: ClientEnvelope = serde_json::from_str(text)
        .map_err(|e| AppError::bad_request("bad_envelope", format!("invalid message: {e}")))?;
    if env.v != PROTOCOL_VERSION {
        return Err(AppError::bad_request(
            "unsupported_version",
            format!("protocol version {} not supported", env.v),
        ));
    }
    Ok(env)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_defaults() {
        let e = parse_client(r#"{"type":"ping","seq":3,"payload":{"t":1}}"#).unwrap();
        assert_eq!((e.kind.as_str(), e.seq, e.v), ("ping", 3, 1));
        let e = parse_client(r#"{"type":"lobby.subscribe"}"#).unwrap();
        assert_eq!(e.seq, 0);
        assert!(e.payload.is_null());
    }

    #[test]
    fn rejects_bad_frames() {
        assert_eq!(parse_client("nope").unwrap_err().code, "bad_envelope");
        assert_eq!(
            parse_client(r#"{"seq":1}"#).unwrap_err().code,
            "bad_envelope"
        );
        assert_eq!(
            parse_client(r#"{"v":2,"type":"ping"}"#).unwrap_err().code,
            "unsupported_version"
        );
    }

    #[test]
    fn server_shapes() {
        let v = serde_json::to_value(ServerMsg::ack(7, json!({"status":"applied"}))).unwrap();
        assert_eq!(v["type"], "ack");
        assert_eq!(v["payload"]["reply_to"], 7);
        let v = serde_json::to_value(ServerMsg::error(
            2,
            &AppError::conflict("not_your_turn", "no"),
        ))
        .unwrap();
        assert_eq!(v["payload"]["code"], "not_your_turn");
    }
}
