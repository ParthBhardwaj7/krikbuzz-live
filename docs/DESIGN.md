# Design

## The plan

| Goal | How it is met |
|---|---|
| Every fan sees every ball, in order | Each ball gets a sequence number in the transaction that stores it; gaps are filled from Postgres |
| The score is always right | One scoring engine (`packages/cricket`) runs on the server, in the browser and in the tests |
| Predictions cannot be cheated | The over locks in the same transaction as its first ball |
| AI never invents a number | The model writes sentences with slots; code fills in every name and number |
| It works with no network | The phone keeps the balls and rebuilds the scorecard itself |

## System

```mermaid
flowchart LR
  Fan[Fan's phone] -- HTTPS and WebSocket --> Caddy
  Caddy --> A[App instance 1]
  Caddy --> B[App instance 2]
  A & B --> PG[(Postgres: the truth)]
  A & B <--> R[(Redis: fan-out and rate limits)]
  A -. commentary, chat checks, answers .-> G[Nemotron, then Gemini]
```

Each instance is one Node process that serves the website, the API and the WebSocket. There is no other service to run.

**The path of one ball**

1. One instance holds a Postgres advisory lock, and only that one bowls. If it dies, the other takes over and keeps the same rhythm, so the next ball is on time. A machine that vanishes without closing its connection is noticed in about 2 seconds.
2. One transaction stores the ball, updates the score, locks or scores predictions, and adds an outbox row.
3. After the commit, the ball goes to local fans and through Redis to the other instance. If publishing fails, the outbox sends it again.
4. Each instance checks the sequence number: next in line is sent, already seen is dropped, a gap is read from Postgres first.
5. Only then is AI commentary asked for. A slow model cannot delay a ball.

**Reconnecting.** The fan is registered for live balls first, then sent everything after their last ball, then switched to live. Nothing can fall in between.

## Database

`apps/api/migrations/`

| Table | Holds |
|---|---|
| `users` | Accounts with unique names. Role is `fan` unless seeded as admin |
| `revoked_tokens` | Logins that were logged out |
| `matches` | Score, edition, last sequence, open over, locked over |
| `players` | Fictional squads |
| `balls` | Every delivery, one column per kind of run. Key: match + seq |
| `outbox_events` | Events that still have to be published |
| `commentary` | One line per ball. An AI line replaces the first line |
| `predictions` | One per fan, per over, per edition |
| `over_results` | Written once, so an over can only be scored once |
| `chat_messages`, `chat_reactions`, `chat_reports` | Visible and blocked messages with their room, reactions and reports |
| `innings_summaries`, `push_subscriptions` | Summaries and wicket alerts |

## API

Errors are always `{"error":{"code","message"}}`.

| Request | Who | Result |
|---|---|---|
| `GET /api/health` | Anyone | `{"status":"ok"}` |
| `POST /api/auth/signup` `{email,password,name}` | Anyone | 201 `{token,user}`; 400, 409 |
| `POST /api/auth/login` `{email,password}` | Anyone | 200 `{token,user}`; 400, 401 |
| `POST /api/auth/reset` `{email,code,password}` | Anyone | A new password, using the recovery code given at sign-up |
| `GET /api/auth/me`; `POST /api/auth/` `logout`, `logout-all`, `name`, `password`, `recovery-code`, `delete` | Fan | The account sheet |
| `GET /api/ready` | Anyone | Whether Postgres and Redis answer. Still 200 while the site can serve saved answers |
| `GET /api/matches`, `GET /api/matches/:id` | Anyone | Matches; one match with squads |
| `GET /api/matches/:id/balls?since=` | Anyone | `{balls:[...]}` after `since` |
| `WS /ws?matchId=&since=` | Anyone | `hello`, missed balls, then live |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Fan | 201; 400 not the open over; 409 locked or duplicate |
| `GET /api/matches/:id/leaderboard?scope=all` | Anyone | Top 20, plus `me` when logged in |
| `POST /api/matches/:id/chat` `{text}`, optional room and reply | Fan | 201; 400, 401, 422 blocked, 429 |
| `POST .../chat/:message/react`, `/report` | Fan | React, or report: three reports hide a message |
| `POST .../chat/:message/remove` | Admin | Hide a message and, if asked, mute its writer |
| `POST /api/matches/:id/ask` `{question}` | Anyone | `{answer,asOf,tools,source}` |
| `POST /api/matches/:id/ask/voice` (WAV, up to 500 KB) | Anyone | `{text}`; 400 not a WAV, 503 when voice is busy |
| `POST /api/matches/:id/simulate` | Admin | 200; 401, 403 |
| `GET /metrics` | Password | Prometheus text: fans connected, ball delay, model calls, rejected sentences |
| `GET .../chat`, `/commentary`, `/summaries`, `/predictions/mine`, `POST .../catchup` | See code | Extra data for the website |

`simulate` actions: `start` (with `oversLimit`), `pause`, `resume`, `inject` (with `event`), `speed` (with `intervalMs`, 500 to 2800).

WebSocket message types: `hello`, `ball`, `commentary`, `over_state`, `leaderboard`, `chat`, `innings_summary`, `edition_start`, `match_status`, `presence`, `error`. Only `ball` has a `seq` field.

## Grounding

The question goes to a rule-based router first, and to the model only when a word is unknown. A typed tool computes the facts from stored balls. The model may phrase them as `{top.name} leads with {top.runs}`. Code rejects digits, number words, player names, unit words, unsupported comparisons, negations, and any statistic that follows the wrong player's name. An answer about the best must include who and how many. A rejected sentence is replaced by a template from the same facts. Anything outside the match gets a fixed refusal.

Questions in Hindi script, which is what the Hindi microphone writes, are first turned into Hinglish. The router and tools live in `packages/cricket`, so the website uses the same code to answer from saved balls when there is no network.

## Chat filter

A local filter reads every message first. It matches how a word sounds, not one spelling, so `madarchud` and `bhnchodd` are the same word to it, and Hindi script is turned into Roman letters first. "Catch chod diya" stays clean because of the words beside it. What passes goes to the model, which judges meaning. If the model is away, a stricter local check decides. Messages an older filter let through are checked again at start-up. The test list is `apps/api/test/chat-words.json`.

Account names go through the same filter, with common surnames such as Jhaveri and Chudasama allowed. If the model is away, the stricter local rules decide, and the model reads those messages again when it returns.

## Voice

Chrome, Edge and Safari use their own speech recognition. Brave blocks that service and Firefox has none, so there the browser records up to 10 seconds and the server asks Gemini to write it down. The recording is not stored.

## Models

Nemotron (`nvidia/nemotron-3.5-super-vl-120b-a12b`) answers first and Gemini Flash-Lite is the backup, inside one time limit per request. A model that keeps failing rests for a while. If both are away, the built-in rules answer. `npm run evals` scores Ask, chat moderation and commentary with the real models.

## Decisions

| Question | Decision |
|---|---|
| Over numbers | The API counts from 0, as balls do. The website and Ask count from 1, as fans do |
| Do extras count in a prediction? | Yes, every run in the over |
| Points | 10 for the right box, 3 for the one next to it |
| An over that is never bowled | Void, no points. A shortened over is scored on its real runs |
| Signup status | 201 |
| A match that ends | The demo starts again on the next ball. `seq` never resets |
| Free hits | After a no-ball only a run out is possible; the engine enforces it |
| A tied match | The side with more boundaries wins |
| Who knows the next ball | Only the server. The generator uses secure random numbers and is not in the website's code |
| Forgotten password | A recovery code, because no email service is connected |
| Postgres down | Pages and scores come from memory, the match waits, and it goes on when Postgres is back |
| Old balls | Removed after `KEEP_BALLS_HOURS` (24) |
| Redis down | Rate limits move into memory; other instances read balls from Postgres |
| Both models down, or no key | Built-in commentary and answers, and a stricter local chat filter |

## What breaks first at 100,000 fans

1. **Reconnect storms.** Recent balls are replayed from memory, and clients wait a random time before reconnecting. Next step: more instances.
2. **Chat.** There are three rooms per match, and a message goes only to people reading that room. Next step: split busy rooms into about 1,000 fans each.
3. **One Node process.** Run the WebSocket hub in several processes, about 10,000 to 20,000 fans each.
4. **One Postgres and one Redis.** A backup is made every six hours, but there is no standby. Next step: a managed database with a replica.
5. **The last seconds before an over.** Take predictions into Redis first, then store them in batches.
