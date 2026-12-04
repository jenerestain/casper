//! Adapter between the API and the rules engine (`crates/rules`).
//!
//! The API treats game state as opaque JSON so it can be persisted as a snapshot
//! and restored after a restart. Everything the API needs from the rules lives
//! behind [`GameEngine`]; swapping the implementation must not touch any caller.
//!
//! [`RulesEngine`] wraps `casper-rules` (the real game). [`StubEngine`] is a tiny
//! race-to-15 counter game kept as a test double for service/ws tests.

use std::sync::Arc;

use serde_json::{Value, json};

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    /// The action is not legal in the current state (shown to the player).
    #[error("{0}")]
    Illegal(String),
    #[error("engine failure: {0}")]
    Internal(String),
}

pub struct Applied {
    pub state: Value,
    /// Domain events produced by the action, forwarded verbatim to clients.
    pub events: Vec<Value>,
}

pub trait GameEngine: Send + Sync + 'static {
    fn name(&self) -> &'static str;
    fn new_game(&self, players: usize, seed: u64) -> Result<Value, EngineError>;
    fn apply(&self, state: &Value, seat: usize, action: &Value) -> Result<Applied, EngineError>;
    /// End the turn on behalf of an absent / idle player (tokens untouched).
    fn skip_turn(&self, state: &Value, seat: usize) -> Result<Applied, EngineError>;
    /// The seat leaves the game for good (tokens back to the bank, skipped from now on).
    fn forfeit(&self, state: &Value, seat: usize) -> Result<Applied, EngineError>;
    /// State as seen by `seat` (hidden information removed); `None` = spectator.
    fn public_view(&self, state: &Value, seat: Option<usize>) -> Value;
    /// Seat whose turn it is; `None` when the game is over.
    fn turn(&self, state: &Value) -> Option<usize>;
    /// Winning seats once the game is over.
    fn winners(&self, state: &Value) -> Option<Vec<usize>>;
    /// Remove information `seat` must not see from the events of an action.
    fn redact_events(&self, events: &[Value], _seat: Option<usize>) -> Vec<Value> {
        events.to_vec()
    }
}

pub fn default_engine() -> Arc<dyn GameEngine> {
    Arc::new(RulesEngine)
}

/// The real rules (`casper-rules`). State is the serde JSON of `GameState`.
pub struct RulesEngine;

mod real {
    use casper_rules as r;

    use super::*;

    fn tag<E: serde::Serialize>(e: &E) -> String {
        serde_json::to_value(e)
            .ok()
            .and_then(|v| v["type"].as_str().map(str::to_string))
            .unwrap_or_else(|| "illegal_action".into())
    }

    fn load(state: &Value) -> Result<r::GameState, EngineError> {
        serde_json::from_value(state.clone())
            .map_err(|e| EngineError::Internal(format!("corrupt state: {e}")))
    }
    fn dump(state: &r::GameState) -> Result<Value, EngineError> {
        serde_json::to_value(state).map_err(|e| EngineError::Internal(e.to_string()))
    }
    fn finish(state: r::GameState, events: Vec<r::Event>) -> Result<Applied, EngineError> {
        let events = events
            .iter()
            .map(|e| serde_json::to_value(e).map_err(|e| EngineError::Internal(e.to_string())))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Applied {
            state: dump(&state)?,
            events,
        })
    }

    impl GameEngine for RulesEngine {
        fn name(&self) -> &'static str {
            "casper-rules"
        }

        fn new_game(&self, players: usize, seed: u64) -> Result<Value, EngineError> {
            let s = r::new_game(players as u8, seed).map_err(|e| EngineError::Illegal(tag(&e)))?;
            dump(&s)
        }

        fn apply(
            &self,
            state: &Value,
            seat: usize,
            action: &Value,
        ) -> Result<Applied, EngineError> {
            let action: r::Action = serde_json::from_value(action.clone())
                .map_err(|e| EngineError::Illegal(format!("invalid_action: {e}")))?;
            let mut s = load(state)?;
            let events = r::apply(&mut s, r::PlayerId(seat as u8), action)
                .map_err(|e| EngineError::Illegal(tag(&e)))?;
            finish(s, events)
        }

        fn skip_turn(&self, state: &Value, seat: usize) -> Result<Applied, EngineError> {
            let mut s = load(state)?;
            let events = r::skip_turn(&mut s, r::PlayerId(seat as u8))
                .map_err(|e| EngineError::Illegal(tag(&e)))?;
            finish(s, events)
        }

        fn forfeit(&self, state: &Value, seat: usize) -> Result<Applied, EngineError> {
            let mut s = load(state)?;
            let events = r::forfeit(&mut s, r::PlayerId(seat as u8))
                .map_err(|e| EngineError::Illegal(tag(&e)))?;
            finish(s, events)
        }

        fn public_view(&self, state: &Value, seat: Option<usize>) -> Value {
            match load(state) {
                Ok(s) => {
                    serde_json::to_value(r::public_view(&s, seat.map(|s| r::PlayerId(s as u8))))
                        .unwrap_or(Value::Null)
                }
                Err(_) => Value::Null,
            }
        }

        fn turn(&self, state: &Value) -> Option<usize> {
            let s = load(state).ok()?;
            (s.phase != r::Phase::GameOver).then_some(s.current.0 as usize)
        }

        fn winners(&self, state: &Value) -> Option<Vec<usize>> {
            let s = load(state).ok()?;
            (s.phase == r::Phase::GameOver)
                .then(|| s.winners.iter().map(|p| p.0 as usize).collect())
        }

        fn redact_events(&self, events: &[Value], seat: Option<usize>) -> Vec<Value> {
            let viewer = seat.map(|s| r::PlayerId(s as u8));
            events
                .iter()
                .map(|v| match serde_json::from_value::<r::Event>(v.clone()) {
                    Ok(e) => serde_json::to_value(e.redact(viewer)).unwrap_or_else(|_| v.clone()),
                    Err(_) => v.clone(),
                })
                .collect()
        }
    }
}

/// Test double: on your turn `{"type":"gain","amount":1..=3}` or `{"type":"pass"}`;
/// first to 15 points wins.
pub struct StubEngine;

const TARGET: i64 = 15;

impl StubEngine {
    fn advance(state: &mut Value) {
        let n = state["scores"].as_array().map_or(1, |a| a.len().max(1)) as i64;
        let gone = |i: i64| {
            state["forfeited"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v.as_i64() == Some(i)))
        };
        let mut t = state["turn"].as_i64().unwrap_or(0);
        for _ in 0..n {
            t = (t + 1) % n;
            if !gone(t) {
                break;
            }
        }
        state["turn"] = json!(t);
    }
}

impl GameEngine for StubEngine {
    fn name(&self) -> &'static str {
        "stub"
    }

    fn new_game(&self, players: usize, seed: u64) -> Result<Value, EngineError> {
        if !(2..=4).contains(&players) {
            return Err(EngineError::Illegal("2-4 players required".into()));
        }
        Ok(
            json!({ "scores": vec![0; players], "turn": 0, "target": TARGET, "seed": seed, "finished": false }),
        )
    }

    fn apply(&self, state: &Value, seat: usize, action: &Value) -> Result<Applied, EngineError> {
        if state["finished"].as_bool().unwrap_or(false) {
            return Err(EngineError::Illegal("game is over".into()));
        }
        if state["turn"].as_u64() != Some(seat as u64) {
            return Err(EngineError::Illegal("not your turn".into()));
        }
        let mut next = state.clone();
        let mut events = vec![];
        match action["type"].as_str() {
            Some("gain") => {
                let amount = action["amount"].as_i64().unwrap_or(0);
                if !(1..=3).contains(&amount) {
                    return Err(EngineError::Illegal("amount must be 1-3".into()));
                }
                let score = next["scores"][seat].as_i64().unwrap_or(0) + amount;
                next["scores"][seat] = json!(score);
                events.push(json!({"type": "gained", "seat": seat, "amount": amount}));
                if score >= TARGET {
                    next["finished"] = json!(true);
                    next["winner"] = json!(seat);
                    return Ok(Applied {
                        state: next,
                        events,
                    });
                }
            }
            Some("pass") => events.push(json!({"type": "passed", "seat": seat})),
            _ => return Err(EngineError::Illegal("unknown action type".into())),
        }
        Self::advance(&mut next);
        Ok(Applied {
            state: next,
            events,
        })
    }

    fn skip_turn(&self, state: &Value, seat: usize) -> Result<Applied, EngineError> {
        self.apply(state, seat, &json!({"type": "pass"}))
    }

    fn forfeit(&self, state: &Value, seat: usize) -> Result<Applied, EngineError> {
        let mut next = state.clone();
        let n = next["scores"].as_array().map_or(0, |a| a.len());
        let mut forfeited: Vec<u64> = next["forfeited"]
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_u64).collect())
            .unwrap_or_default();
        if seat >= n || forfeited.contains(&(seat as u64)) {
            return Err(EngineError::Illegal("already_forfeited".into()));
        }
        forfeited.push(seat as u64);
        let active: Vec<usize> = (0..n)
            .filter(|i| !forfeited.contains(&(*i as u64)))
            .collect();
        next["forfeited"] = json!(forfeited);
        if active.len() <= 1 {
            next["finished"] = json!(true);
            if let Some(w) = active.first() {
                next["winner"] = json!(w);
            }
        } else if next["turn"].as_u64() == Some(seat as u64) {
            let mut t = seat;
            while forfeited.contains(&(t as u64)) {
                t = (t + 1) % n;
            }
            next["turn"] = json!(t);
        }
        Ok(Applied {
            state: next,
            events: vec![json!({"type": "forfeited", "player": seat})],
        })
    }

    fn public_view(&self, state: &Value, _seat: Option<usize>) -> Value {
        let mut v = state.clone();
        if let Some(o) = v.as_object_mut() {
            o.remove("seed"); // hidden information example
        }
        v
    }

    fn turn(&self, state: &Value) -> Option<usize> {
        if state["finished"].as_bool().unwrap_or(false) {
            None
        } else {
            state["turn"].as_u64().map(|t| t as usize)
        }
    }

    fn winners(&self, state: &Value) -> Option<Vec<usize>> {
        state["winner"].as_u64().map(|w| vec![w as usize])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stub_plays_to_completion() {
        let e = StubEngine;
        let mut s = e.new_game(2, 7).unwrap();
        assert_eq!(e.turn(&s), Some(0));
        assert!(
            e.apply(&s, 1, &json!({"type":"pass"})).is_err(),
            "wrong seat"
        );
        assert!(e.apply(&s, 0, &json!({"type":"gain","amount":9})).is_err());
        let mut seat = 0;
        for _ in 0..40 {
            if e.turn(&s).is_none() {
                break;
            }
            s = e
                .apply(&s, seat, &json!({"type":"gain","amount":3}))
                .unwrap()
                .state;
            seat = e.turn(&s).unwrap_or(seat);
        }
        assert_eq!(e.winners(&s), Some(vec![0]));
        assert!(e.public_view(&s, Some(0)).get("seed").is_none());
        assert!(e.new_game(5, 1).is_err());
    }
}

#[cfg(test)]
mod real_tests {
    use super::*;

    #[test]
    fn real_engine_roundtrip_through_json() {
        let e = RulesEngine;
        let s = e.new_game(2, 42).unwrap();
        assert_eq!(e.turn(&s), Some(0));
        let a = json!({"type":"take_three_different","colors":["white","blue","green"]});
        assert!(e.apply(&s, 1, &a).is_err(), "not seat 1's turn");
        let out = e.apply(&s, 0, &a).unwrap();
        assert_eq!(e.turn(&out.state), Some(1));
        assert!(!out.events.is_empty());
        assert!(
            e.public_view(&out.state, Some(1)).get("decks").is_none(),
            "decks are hidden"
        );
        let skipped = e.skip_turn(&out.state, 1).unwrap();
        assert_eq!(e.turn(&skipped.state), Some(0));
        assert!(e.apply(&s, 0, &json!({"type":"bogus"})).is_err());
    }

    /// B1: the shuffle seed reproduces the deck order and must never reach a client.
    #[test]
    fn public_view_has_no_seed_and_no_deck_order() {
        let e = RulesEngine;
        let s = e.new_game(3, 0xC0FFEE_u64).unwrap();
        assert!(
            s["config"]["seed"].is_u64(),
            "the stored state keeps the seed"
        );
        for seat in [None, Some(0), Some(2)] {
            let v = e.public_view(&s, seat);
            let text = v.to_string();
            assert!(!text.contains("seed"), "seed leaked to {seat:?}: {text}");
            assert!(v.get("decks").is_none());
            assert_eq!(v["config"]["player_count"], 3);
            assert_eq!(v["config"]["target_score"], 15);
            assert!(v["deck_counts"].is_array());
        }
    }

    #[test]
    fn spectator_view_and_blind_reserve_redaction() {
        let e = RulesEngine;
        let s = e.new_game(2, 9).unwrap();
        let out = e
            .apply(&s, 0, &json!({"type":"reserve_deck","tier":2}))
            .unwrap();
        let spectator = e.public_view(&out.state, None);
        assert!(spectator["viewer"].is_null());
        assert!(spectator["players"][0]["reserved"][0]["card"].is_null());
        let owner = e.public_view(&out.state, Some(0));
        assert!(owner["players"][0]["reserved"][0]["card"].is_object());
        let opp = e.public_view(&out.state, Some(1));
        assert!(opp["players"][0]["reserved"][0]["card"].is_null());
        assert!(e.redact_events(&out.events, Some(1))[0]["card"].is_null());
        assert!(e.redact_events(&out.events, None)[0]["card"].is_null());
        assert!(e.redact_events(&out.events, Some(0))[0]["card"].is_u64());
    }

    #[test]
    fn forfeit_through_the_adapter() {
        let e = RulesEngine;
        let s = e.new_game(2, 9).unwrap();
        let out = e.forfeit(&s, 0).unwrap();
        assert_eq!(e.turn(&out.state), None);
        assert_eq!(e.winners(&out.state), Some(vec![1]));
        assert!(e.forfeit(&out.state, 1).is_err());
    }
}
