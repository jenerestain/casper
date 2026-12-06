-- Fail fast instead of queueing behind long transactions (ALTER TABLE takes ACCESS EXCLUSIVE on rooms).
SET LOCAL lock_timeout = '5s';

-- Private rooms never appear in the open-tables list; joining needs the (unguessable) room link/code.
ALTER TABLE rooms ADD COLUMN is_private boolean NOT NULL DEFAULT false;
CREATE INDEX rooms_public_status ON rooms (status) WHERE NOT is_private;

-- Players the host kicked: they cannot rejoin that room for as long as it exists.
CREATE TABLE room_bans (
    room_id   uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL REFERENCES profiles(id),
    banned_by uuid NOT NULL REFERENCES profiles(id),
    banned_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (room_id, user_id)
);
