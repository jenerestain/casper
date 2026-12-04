//! Single-use, short-lived WebSocket tickets.
//!
//! Browsers cannot set headers on `new WebSocket`, and putting the API key in the URL leaks it
//! into proxy logs. Instead the client `POST /api/ws/ticket`s (API key header + Kratos session)
//! and opens `/api/ws?ticket=<t>`. A ticket is random (2 × 122 bits from the OS CSPRNG), bound to
//! the Kratos identity (and session, when Kratos reports one), valid for [`TICKET_TTL`] and
//! consumed by its first use. State is in memory: correct for a single API instance (a
//! multi-instance deployment would need a shared store such as Redis); a restart simply
//! invalidates outstanding tickets and the client fetches a new one.

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use uuid::Uuid;

pub const TICKET_TTL: Duration = Duration::from_secs(30);
/// Outstanding tickets per identity / overall: bounds memory under abuse.
const MAX_PER_IDENTITY: usize = 10;
const MAX_TOTAL: usize = 10_000;

struct Entry {
    identity: Uuid,
    session: Option<Uuid>,
    expires: Instant,
}

#[derive(Default)]
pub struct TicketStore {
    inner: Mutex<HashMap<String, Entry>>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Bound {
    pub identity: Uuid,
    pub session: Option<Uuid>,
}

impl TicketStore {
    /// Mint a ticket; `None` when the identity (or the server) has too many outstanding.
    pub fn issue(&self, identity: Uuid, session: Option<Uuid>) -> Option<String> {
        self.issue_with_ttl(identity, session, TICKET_TTL)
    }

    pub fn issue_with_ttl(
        &self,
        identity: Uuid,
        session: Option<Uuid>,
        ttl: Duration,
    ) -> Option<String> {
        let now = Instant::now();
        let mut m = self.inner.lock().unwrap();
        m.retain(|_, e| e.expires > now); // cleanup on every issue
        if m.len() >= MAX_TOTAL
            || m.values().filter(|e| e.identity == identity).count() >= MAX_PER_IDENTITY
        {
            return None;
        }
        let t = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        m.insert(
            t.clone(),
            Entry {
                identity,
                session,
                expires: now + ttl,
            },
        );
        Some(t)
    }

    /// Remove and return the binding; `None` when unknown, already used or expired.
    pub fn consume(&self, ticket: &str) -> Option<Bound> {
        let e = self.inner.lock().unwrap().remove(ticket)?;
        (e.expires > Instant::now()).then_some(Bound {
            identity: e.identity,
            session: e.session,
        })
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.inner.lock().unwrap().len()
    }
}

pub fn query_param<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query.split('&').find_map(|kv| {
        kv.split_once('=')
            .filter(|(k, _)| *k == name)
            .map(|(_, v)| v)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_use_and_bound() {
        let s = TicketStore::default();
        let (id, sess) = (Uuid::new_v4(), Some(Uuid::new_v4()));
        let t = s.issue(id, sess).unwrap();
        assert_eq!(t.len(), 64);
        assert_eq!(
            s.consume(&t),
            Some(Bound {
                identity: id,
                session: sess
            })
        );
        assert_eq!(s.consume(&t), None, "reuse rejected");
        assert_eq!(s.consume("nope"), None);
    }

    #[test]
    fn tickets_are_unique() {
        let s = TicketStore::default();
        let id = Uuid::new_v4();
        assert_ne!(s.issue(id, None), s.issue(id, None));
    }

    #[test]
    fn expiry_and_cleanup() {
        let s = TicketStore::default();
        let id = Uuid::new_v4();
        let t = s.issue_with_ttl(id, None, Duration::ZERO).unwrap();
        assert_eq!(s.consume(&t), None);
        let _ = s.issue_with_ttl(id, None, Duration::ZERO);
        s.issue(Uuid::new_v4(), None).unwrap();
        assert_eq!(s.len(), 1, "expired entries purged on issue");
    }

    #[test]
    fn per_identity_cap() {
        let s = TicketStore::default();
        let id = Uuid::new_v4();
        for _ in 0..MAX_PER_IDENTITY {
            assert!(s.issue(id, None).is_some());
        }
        assert!(s.issue(id, None).is_none());
        assert!(s.issue(Uuid::new_v4(), None).is_some());
    }

    #[test]
    fn query() {
        assert_eq!(query_param("a=1&ticket=abc&b=2", "ticket"), Some("abc"));
        assert_eq!(query_param("x=1", "ticket"), None);
    }
}
