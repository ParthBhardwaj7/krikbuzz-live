-- Accounts: one owner per name, tokens that can be cancelled, a recovery code, and a mute for chat.
ALTER TABLE users
  ADD COLUMN name_key text,
  ADD COLUMN token_version int NOT NULL DEFAULT 0,
  ADD COLUMN recovery_hash text,
  ADD COLUMN muted_until timestamptz;
-- Older accounts may share a name. The first keeps it; the others keep working without a key.
UPDATE users u SET name_key = k.key
  FROM (SELECT DISTINCT ON (key) id, key FROM (SELECT id, created_at, lower(regexp_replace(name, '[[:space:][:punct:]]', '', 'g')) AS key FROM users) x WHERE key <> '' ORDER BY key, created_at) k
  WHERE k.id = u.id;
CREATE UNIQUE INDEX users_name_key_idx ON users (name_key);

CREATE TABLE revoked_tokens (jti text PRIMARY KEY, expires_at timestamptz NOT NULL);

-- Chat: rooms, replies, reactions and reports.
ALTER TABLE chat_messages
  ADD COLUMN room text NOT NULL DEFAULT 'all' CHECK (room IN ('all', 'a', 'b')),
  ADD COLUMN reply_to bigint REFERENCES chat_messages(id) ON DELETE SET NULL;
DROP INDEX chat_recent_idx;
CREATE INDEX chat_recent_idx ON chat_messages (match_id, room, id DESC) WHERE status = 'visible';
CREATE INDEX chat_reply_idx ON chat_messages (reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX chat_user_idx ON chat_messages (user_id);
CREATE TABLE chat_reactions (
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE chat_reports (
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
-- Lets the clean-up find old balls without reading the whole table.
CREATE INDEX balls_age_idx ON balls (created_at);
