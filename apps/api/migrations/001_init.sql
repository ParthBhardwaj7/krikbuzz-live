CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- open_over_key / locked_through_key = innings * 100 + over (over counts from zero).
CREATE TABLE matches (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{1,40}$'),
  title text NOT NULL,
  team_a jsonb NOT NULL,
  team_b jsonb NOT NULL,
  overs_limit int NOT NULL CHECK (overs_limit BETWEEN 1 AND 50),
  loops boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'paused', 'completed')),
  edition int NOT NULL DEFAULT 1,
  edition_start_seq bigint NOT NULL DEFAULT 1,
  last_seq bigint NOT NULL DEFAULT 0,
  score jsonb,
  result text,
  open_over_key int DEFAULT 100,
  locked_through_key int NOT NULL DEFAULT 0,
  interval_ms int NOT NULL DEFAULT 2500 CHECK (interval_ms BETWEEN 100 AND 2800),
  inject text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE players (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  id text NOT NULL,
  team text NOT NULL,
  name text NOT NULL,
  batting_order int NOT NULL,
  role text NOT NULL,
  PRIMARY KEY (match_id, id)
);

CREATE TABLE balls (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  edition int NOT NULL,
  innings int NOT NULL CHECK (innings IN (1, 2)),
  over int NOT NULL,
  legal_in_over int NOT NULL CHECK (legal_in_over BETWEEN 0 AND 6),
  striker_id text NOT NULL,
  non_striker_id text NOT NULL,
  bowler_id text NOT NULL,
  runs_bat int NOT NULL CHECK (runs_bat >= 0),
  completed_runs int NOT NULL CHECK (completed_runs >= 0),
  is_boundary boolean NOT NULL,
  wide_runs int NOT NULL CHECK (wide_runs >= 0),
  no_ball_runs int NOT NULL CHECK (no_ball_runs BETWEEN 0 AND 1),
  byes int NOT NULL CHECK (byes >= 0),
  leg_byes int NOT NULL CHECK (leg_byes >= 0),
  penalty_runs int NOT NULL CHECK (penalty_runs >= 0),
  is_legal boolean NOT NULL,
  is_ball_faced boolean NOT NULL,
  wicket_kind text CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket')),
  dismissed_player_id text,
  message json NOT NULL, -- exactly what fans received, so a replay is byte for byte the same
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  CHECK (is_legal = (wide_runs = 0 AND no_ball_runs = 0)),
  CHECK (wide_runs = 0 OR (runs_bat = 0 AND no_ball_runs = 0 AND byes = 0 AND leg_byes = 0)),
  CHECK ((wicket_kind IS NULL) = (dismissed_player_id IS NULL)),
  CHECK (no_ball_runs = 0 OR wicket_kind IS NULL OR wicket_kind = 'runout'),
  CHECK (wide_runs = 0 OR wicket_kind IS NULL OR wicket_kind IN ('stumped', 'runout', 'hitwicket'))
);
CREATE INDEX balls_over_idx ON balls (match_id, edition, innings, over);

CREATE TABLE outbox_events (
  id bigserial PRIMARY KEY,
  event_type text NOT NULL,
  aggregate_id text NOT NULL,
  sequence_number bigint NOT NULL,
  payload json NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  UNIQUE (event_type, aggregate_id, sequence_number)
);
CREATE INDEX outbox_unpublished_idx ON outbox_events (id) WHERE published_at IS NULL;

CREATE TABLE commentary (
  match_id text NOT NULL,
  seq bigint NOT NULL,
  text text NOT NULL,
  source text NOT NULL CHECK (source IN ('fallback', 'ai')),
  model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, seq) REFERENCES balls (match_id, seq) ON DELETE CASCADE
);

CREATE TABLE predictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  edition int NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings int NOT NULL,
  over int NOT NULL,
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scored', 'void')),
  points int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  scored_at timestamptz,
  UNIQUE (match_id, edition, user_id, innings, over)
);
CREATE INDEX predictions_open_idx ON predictions (match_id, edition, innings, over) WHERE status = 'open';

CREATE TABLE over_results (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  edition int NOT NULL,
  innings int NOT NULL,
  over int NOT NULL,
  runs int NOT NULL,
  bucket text NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, edition, innings, over)
);

CREATE TABLE chat_messages (
  id bigserial PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text text NOT NULL,
  status text NOT NULL CHECK (status IN ('visible', 'blocked')),
  reason text,
  checked_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_recent_idx ON chat_messages (match_id, id DESC) WHERE status = 'visible';

CREATE TABLE innings_summaries (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  edition int NOT NULL,
  innings int NOT NULL,
  summary text NOT NULL,
  highlights jsonb NOT NULL,
  source text NOT NULL,
  end_seq bigint NOT NULL,
  PRIMARY KEY (match_id, edition, innings)
);

CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  last_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
