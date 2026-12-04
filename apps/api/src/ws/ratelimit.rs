//! Per-connection token bucket. Every WebSocket gets one for all messages and a
//! stricter one for chat; exceeding either closes the socket with 1008.

use std::time::Instant;

pub const MSG_BURST: f64 = 10.0;
pub const MSG_PER_SEC: f64 = 5.0;
pub const CHAT_BURST: f64 = 5.0;
pub const CHAT_PER_SEC: f64 = 1.0;

#[derive(Debug)]
pub struct TokenBucket {
    capacity: f64,
    refill_per_sec: f64,
    tokens: f64,
    last: Instant,
}

impl TokenBucket {
    pub fn new(capacity: f64, refill_per_sec: f64) -> Self {
        Self::new_at(capacity, refill_per_sec, Instant::now())
    }

    pub fn new_at(capacity: f64, refill_per_sec: f64, now: Instant) -> Self {
        Self {
            capacity,
            refill_per_sec,
            tokens: capacity,
            last: now,
        }
    }

    pub fn allow(&mut self) -> bool {
        self.allow_at(Instant::now())
    }

    /// Take one token if available (time is injectable for tests).
    pub fn allow_at(&mut self, now: Instant) -> bool {
        let elapsed = now.saturating_duration_since(self.last).as_secs_f64();
        self.last = now;
        self.tokens = (self.tokens + elapsed * self.refill_per_sec).min(self.capacity);
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn burst_then_refill() {
        let t0 = Instant::now();
        let mut b = TokenBucket::new_at(MSG_BURST, MSG_PER_SEC, t0);
        for i in 0..10 {
            assert!(b.allow_at(t0), "burst message {i}");
        }
        assert!(
            !b.allow_at(t0),
            "11th message at the same instant is refused"
        );
        assert!(
            !b.allow_at(t0 + Duration::from_millis(100)),
            "0.5 token only"
        );
        assert!(
            b.allow_at(t0 + Duration::from_millis(200)),
            "1 token after 200ms at 5/s"
        );
        assert!(!b.allow_at(t0 + Duration::from_millis(200)));
    }

    #[test]
    fn never_exceeds_capacity() {
        let t0 = Instant::now();
        let mut b = TokenBucket::new_at(CHAT_BURST, CHAT_PER_SEC, t0);
        let later = t0 + Duration::from_secs(3600);
        let allowed = (0..20).filter(|_| b.allow_at(later)).count();
        assert_eq!(allowed, 5);
    }

    #[test]
    fn chat_is_one_per_second_sustained() {
        let t0 = Instant::now();
        let mut b = TokenBucket::new_at(CHAT_BURST, CHAT_PER_SEC, t0);
        for _ in 0..5 {
            assert!(b.allow_at(t0));
        }
        assert!(!b.allow_at(t0));
        assert!(b.allow_at(t0 + Duration::from_secs(1)));
        assert!(!b.allow_at(t0 + Duration::from_millis(1500)));
    }
}
