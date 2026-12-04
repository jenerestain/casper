CREATE TABLE profiles (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kratos_identity_id uuid NOT NULL UNIQUE,
    username           text NOT NULL,
    email              text,
    display_name       text NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX profiles_username_lower ON profiles (lower(username));

CREATE TABLE rooms (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code        text NOT NULL UNIQUE,
    name        text NOT NULL,
    host_id     uuid NOT NULL REFERENCES profiles(id),
    max_players smallint NOT NULL CHECK (max_players BETWEEN 2 AND 4),
    status      text NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby','playing','finished','closed')),
    game_id     uuid,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rooms_status ON rooms (status);

CREATE TABLE room_members (
    room_id   uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL REFERENCES profiles(id),
    seat      smallint,
    presence  text NOT NULL DEFAULT 'present' CHECK (presence IN ('present','away','forfeited')),
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (room_id, user_id)
);
CREATE INDEX room_members_user ON room_members (user_id);

CREATE TABLE games (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id    uuid NOT NULL UNIQUE REFERENCES rooms(id) ON DELETE CASCADE,
    status     text NOT NULL DEFAULT 'playing' CHECK (status IN ('playing','finished','abandoned')),
    engine     text NOT NULL,
    state      jsonb NOT NULL,
    version    integer NOT NULL DEFAULT 0,
    winners    jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Append-only action log. (game_id, action_id) makes client retries idempotent.
CREATE TABLE game_actions (
    id         bigserial PRIMARY KEY,
    game_id    uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    version    integer NOT NULL,
    seat       smallint,
    action_id  uuid NOT NULL,
    action     jsonb NOT NULL,
    events     jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (game_id, action_id),
    UNIQUE (game_id, version)
);

CREATE TABLE chat_messages (
    id            bigserial PRIMARY KEY,
    room_id       uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id       uuid NOT NULL REFERENCES profiles(id),
    client_msg_id uuid,
    body          text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (room_id, user_id, client_msg_id)
);
CREATE INDEX chat_room_id ON chat_messages (room_id, id);
