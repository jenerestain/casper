//! Registry of live connections, their room attachment and the per-room event
//! counter. All methods are synchronous and short (std mutex, no awaits inside).

use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU16, Ordering},
    },
};

use serde_json::{Value, json};
use tokio::sync::{
    Notify,
    mpsc::{self, error::TrySendError},
};
use uuid::Uuid;

use super::protocol::ServerMsg;

pub type ConnId = u64;

/// Messages a connection may have queued for its writer before it counts as too slow.
pub const OUTBOX_CAPACITY: usize = 256;

/// WebSocket close codes used by the server.
pub mod close {
    /// Policy violation (rate limit, invalid session).
    pub const POLICY: u16 = 1008;
    /// Try again later: the client was too slow to drain its queue.
    pub const TRY_AGAIN: u16 = 1013;
    /// Server restarted state / missed events: reconnect and `room.resume`.
    pub const RESYNC: u16 = 1012;
    /// Application code: the host removed this user from the room (reason `kicked_by_host`).
    pub const KICKED: u16 = 4003;
}

#[derive(Default)]
struct Kill {
    notify: Notify,
    code: AtomicU16,
}

/// Bounded, never-blocking queue towards one socket's writer task. A full queue
/// means the client cannot keep up: the connection is dropped (it reconnects and
/// resumes from a snapshot) instead of buffering without limit.
#[derive(Clone)]
pub struct Outbox {
    tx: mpsc::Sender<ServerMsg>,
    kill: Arc<Kill>,
}

impl Outbox {
    pub fn channel(capacity: usize) -> (Outbox, mpsc::Receiver<ServerMsg>) {
        let (tx, rx) = mpsc::channel(capacity);
        (
            Outbox {
                tx,
                kill: Arc::new(Kill::default()),
            },
            rx,
        )
    }

    /// Queue a message; on a full queue the connection is dropped. Returns false if not queued.
    pub fn send(&self, msg: ServerMsg) -> bool {
        match self.tx.try_send(msg) {
            Ok(()) => true,
            Err(TrySendError::Full(_)) => {
                self.kill(close::TRY_AGAIN);
                false
            }
            Err(TrySendError::Closed(_)) => false,
        }
    }

    /// Ask the session task to close the socket with `code`.
    pub fn kill(&self, code: u16) {
        self.kill.code.store(code, Ordering::SeqCst);
        self.kill.notify.notify_one();
    }

    /// Resolves with the close code once somebody called [`Outbox::kill`].
    pub async fn killed(&self) -> u16 {
        self.kill.notify.notified().await;
        self.kill.code.load(Ordering::SeqCst)
    }
}

struct Conn {
    user: Uuid,
    tx: Outbox,
    room: Option<Uuid>,
    lobby: bool,
}

#[derive(Default)]
struct RoomChan {
    seq: u64,
    conns: HashSet<ConnId>,
}

#[derive(Default)]
struct Inner {
    next: ConnId,
    conns: HashMap<ConnId, Conn>,
    rooms: HashMap<Uuid, RoomChan>,
    gens: HashMap<(Uuid, Uuid), u64>,
}

#[derive(Default)]
pub struct Hub {
    inner: Mutex<Inner>,
}

/// A user whose last connection to a room just went away.
pub type WentOffline = (Uuid, Uuid);

impl Inner {
    fn user_online(&self, room: Uuid, user: Uuid) -> bool {
        self.rooms.get(&room).is_some_and(|r| {
            r.conns
                .iter()
                .any(|c| self.conns.get(c).is_some_and(|c| c.user == user))
        })
    }

    /// Detach `conn` from its room; returns Some((room,user)) if that was the user's last socket there.
    fn detach(&mut self, conn: ConnId) -> Option<WentOffline> {
        let (room, user) = {
            let c = self.conns.get_mut(&conn)?;
            (c.room.take()?, c.user)
        };
        if let Some(r) = self.rooms.get_mut(&room) {
            r.conns.remove(&conn);
        }
        (!self.user_online(room, user)).then_some((room, user))
    }
}

impl Hub {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn register(&self, user: Uuid, tx: Outbox) -> ConnId {
        let mut g = self.lock();
        g.next += 1;
        let id = g.next;
        g.conns.insert(
            id,
            Conn {
                user,
                tx,
                room: None,
                lobby: false,
            },
        );
        id
    }

    pub fn unregister(&self, conn: ConnId) -> Option<WentOffline> {
        let mut g = self.lock();
        let off = g.detach(conn);
        g.conns.remove(&conn);
        off
    }

    /// Attach to a room (leaving the previous one). Returns (previous room offline?, this user newly online?).
    pub fn attach_room(&self, conn: ConnId, room: Uuid) -> (Option<WentOffline>, bool) {
        let mut g = self.lock();
        let Some(user) = g.conns.get(&conn).map(|c| c.user) else {
            return (None, false);
        };
        let was_online = g.user_online(room, user);
        let prev = if g.conns.get(&conn).and_then(|c| c.room) == Some(room) {
            None
        } else {
            g.detach(conn)
        };
        g.rooms.entry(room).or_default().conns.insert(conn);
        if let Some(c) = g.conns.get_mut(&conn) {
            c.room = Some(room);
        }
        (prev, !was_online)
    }

    /// Detach `conn` from its room channel (e.g. a resume that failed after attaching).
    pub fn detach_conn(&self, conn: ConnId) -> Option<WentOffline> {
        self.lock().detach(conn)
    }

    pub fn conn_room(&self, conn: ConnId) -> Option<Uuid> {
        self.lock().conns.get(&conn).and_then(|c| c.room)
    }

    pub fn set_lobby(&self, conn: ConnId, on: bool) {
        if let Some(c) = self.lock().conns.get_mut(&conn) {
            c.lobby = on;
        }
    }

    pub fn user_online(&self, room: Uuid, user: Uuid) -> bool {
        self.lock().user_online(room, user)
    }

    pub fn online_users(&self, room: Uuid) -> HashSet<Uuid> {
        let g = self.lock();
        g.rooms
            .get(&room)
            .map(|r| {
                r.conns
                    .iter()
                    .filter_map(|c| g.conns.get(c).map(|c| c.user))
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn seq(&self, room: Uuid) -> u64 {
        self.lock().rooms.get(&room).map_or(0, |r| r.seq)
    }

    pub fn send(&self, conn: ConnId, msg: ServerMsg) {
        if let Some(c) = self.lock().conns.get(&conn) {
            c.tx.send(msg);
        }
    }

    /// Broadcast to everyone attached to `room`; returns the assigned seq.
    pub fn broadcast_room(&self, room: Uuid, kind: &str, payload: Value) -> u64 {
        self.broadcast_room_with(room, kind, |_| payload.clone())
    }

    /// Like `broadcast_room`, with a per-recipient payload (e.g. per-player game view).
    pub fn broadcast_room_with(&self, room: Uuid, kind: &str, f: impl Fn(Uuid) -> Value) -> u64 {
        let mut g = self.lock();
        let r = g.rooms.entry(room).or_default();
        r.seq += 1;
        let seq = r.seq;
        let ids: Vec<ConnId> = r.conns.iter().copied().collect();
        for id in ids {
            if let Some(c) = g.conns.get(&id) {
                c.tx.send(ServerMsg::new(kind, seq, f(c.user)));
            }
        }
        seq
    }

    pub fn broadcast_lobby(&self, kind: &str, payload: Value) {
        let g = self.lock();
        for c in g.conns.values().filter(|c| c.lobby) {
            c.tx.send(ServerMsg::new(kind, 0, payload.clone()));
        }
    }

    /// The user is no longer a member: detach all their sockets from the room.
    pub fn evict_user(&self, room: Uuid, user: Uuid) {
        let mut g = self.lock();
        let ids: Vec<ConnId> = g
            .rooms
            .get(&room)
            .map(|r| {
                r.conns
                    .iter()
                    .copied()
                    .filter(|c| g.conns.get(c).is_some_and(|c| c.user == user))
                    .collect()
            })
            .unwrap_or_default();
        for id in ids {
            g.detach(id);
            if let Some(c) = g.conns.get(&id) {
                c.tx.send(ServerMsg::new("room.left", 0, json!({ "room_id": room })));
            }
        }
    }

    /// The host kicked `user`: tell their sockets why, detach them and close with [`close::KICKED`].
    /// Returns how many sockets were closed.
    pub fn kick_user(&self, room: Uuid, user: Uuid) -> usize {
        let mut g = self.lock();
        let ids: Vec<ConnId> = g
            .rooms
            .get(&room)
            .map(|r| {
                r.conns
                    .iter()
                    .copied()
                    .filter(|c| g.conns.get(c).is_some_and(|c| c.user == user))
                    .collect()
            })
            .unwrap_or_default();
        for id in &ids {
            g.detach(*id);
            if let Some(c) = g.conns.get(id) {
                c.tx.send(ServerMsg::new(
                    "room.kicked",
                    0,
                    json!({ "room_id": room, "reason": "kicked_by_host" }),
                ));
                c.tx.kill(close::KICKED);
            }
        }
        ids.len()
    }

    /// Room deleted: notify and detach everyone, forget the counter.
    pub fn drop_room(&self, room: Uuid) {
        let mut g = self.lock();
        let ids: Vec<ConnId> = g
            .rooms
            .get(&room)
            .map(|r| r.conns.iter().copied().collect())
            .unwrap_or_default();
        for id in ids {
            if let Some(c) = g.conns.get_mut(&id) {
                c.room = None;
                c.tx.send(ServerMsg::new("room.closed", 0, json!({ "room_id": room })));
            }
        }
        g.rooms.remove(&room);
    }

    /// Close every socket with `code` (event bus lagged: clients must reconnect and resume,
    /// which sends them an authoritative snapshot).
    pub fn close_all(&self, code: u16) -> usize {
        let g = self.lock();
        for c in g.conns.values() {
            c.tx.kill(code);
        }
        g.conns.len()
    }

    // ---- presence generations (invalidate stale grace timers) ----
    pub fn bump_gen(&self, room: Uuid, user: Uuid) -> u64 {
        let mut g = self.lock();
        let e = g.gens.entry((room, user)).or_insert(0);
        *e += 1;
        *e
    }
    pub fn gen_matches(&self, room: Uuid, user: Uuid, generation: u64) -> bool {
        self.lock().gens.get(&(room, user)).copied() == Some(generation)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attach_broadcast_and_presence_counting() {
        let hub = Hub::default();
        let (room, ua, ub) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        let (txa, mut rxa) = Outbox::channel(16);
        let (txb, mut rxb) = Outbox::channel(16);
        let (txa2, _rxa2) = Outbox::channel(16);
        let a = hub.register(ua, txa);
        let b = hub.register(ub, txb);
        let a2 = hub.register(ua, txa2);
        assert_eq!(hub.attach_room(a, room), (None, true));
        assert_eq!(hub.attach_room(b, room), (None, true));
        assert_eq!(
            hub.attach_room(a2, room),
            (None, false),
            "second tab is not 'newly online'"
        );

        let s1 = hub.broadcast_room(room, "x", json!(1));
        let s2 = hub.broadcast_room(room, "x", json!(2));
        assert_eq!((s1, s2), (1, 2));
        assert_eq!(rxa.try_recv().unwrap().seq, 1);
        assert_eq!(rxb.try_recv().unwrap().payload, json!(1));

        assert_eq!(hub.unregister(a), None, "other tab still online");
        assert_eq!(hub.unregister(a2), Some((room, ua)));
        assert!(!hub.user_online(room, ua));
        assert!(hub.user_online(room, ub));
    }

    #[tokio::test]
    async fn slow_consumer_is_dropped_instead_of_buffered() {
        let hub = Hub::default();
        let (room, ua) = (Uuid::new_v4(), Uuid::new_v4());
        let (tx, _rx) = Outbox::channel(2);
        let probe = tx.clone();
        let c = hub.register(ua, tx);
        hub.attach_room(c, room);
        for i in 0..5 {
            hub.broadcast_room(room, "x", json!(i));
        }
        assert_eq!(probe.killed().await, close::TRY_AGAIN);
    }

    #[tokio::test]
    async fn close_all_signals_every_connection() {
        let hub = Hub::default();
        let (tx1, _r1) = Outbox::channel(2);
        let (tx2, _r2) = Outbox::channel(2);
        let (p1, p2) = (tx1.clone(), tx2.clone());
        hub.register(Uuid::new_v4(), tx1);
        hub.register(Uuid::new_v4(), tx2);
        assert_eq!(hub.close_all(close::RESYNC), 2);
        assert_eq!(p1.killed().await, close::RESYNC);
        assert_eq!(p2.killed().await, close::RESYNC);
    }

    #[tokio::test]
    async fn kicked_user_is_told_detached_and_closed() {
        let hub = Hub::default();
        let (room, host, guest) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        let (txh, mut rxh) = Outbox::channel(16);
        let (txg, mut rxg) = Outbox::channel(16);
        let probe = txg.clone();
        let h = hub.register(host, txh);
        let g = hub.register(guest, txg);
        hub.attach_room(h, room);
        hub.attach_room(g, room);
        assert_eq!(hub.kick_user(room, guest), 1);
        let m = rxg.try_recv().unwrap();
        assert_eq!(m.kind, "room.kicked");
        assert_eq!(m.payload["reason"], "kicked_by_host");
        assert_eq!(probe.killed().await, close::KICKED);
        assert!(!hub.user_online(room, guest));
        assert!(hub.user_online(room, host));
        // the host's socket is untouched
        assert!(rxh.try_recv().is_err());
    }

    #[test]
    fn per_recipient_payload_and_generations() {
        let hub = Hub::default();
        let (room, ua) = (Uuid::new_v4(), Uuid::new_v4());
        let (tx, mut rx) = Outbox::channel(16);
        let c = hub.register(ua, tx);
        hub.attach_room(c, room);
        hub.broadcast_room_with(room, "v", |u| json!({ "me": u }));
        assert_eq!(rx.try_recv().unwrap().payload["me"], json!(ua));
        let g1 = hub.bump_gen(room, ua);
        assert!(hub.gen_matches(room, ua, g1));
        hub.bump_gen(room, ua);
        assert!(!hub.gen_matches(room, ua, g1));
    }
}
