-- Profile pictures: one processed 64x64 PNG per profile (bytea), versioned so URLs can be immutable.
CREATE SEQUENCE avatar_version_seq;

CREATE TABLE avatars (
    profile_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    png        bytea NOT NULL,
    etag       text NOT NULL,
    version    bigint NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('upload', 'preset')),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 0 = no picture (initials fallback); otherwise the version of the stored avatar.
ALTER TABLE profiles ADD COLUMN avatar_v bigint NOT NULL DEFAULT 0;
