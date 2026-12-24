# Krikbuzz Live

Live cricket, ball by ball. Fans follow a match in real time, call the runs in the next over, chat, and ask the match questions in English or Hinglish. The scorecard keeps working with no network.

All teams and players are fictional, and the matches are simulated.

## Run it

You need Node 22 or newer and Docker.

```bash
npm install
cp .env.example .env      # fill in JWT_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD
npm run infra             # Postgres on 55432, Redis on 56379
npm run build
npm start                 # http://localhost:3000
```

For AI commentary and answers, add `NVIDIA_API_KEY` or `GEMINI_API_KEY` to `.env`. Without a key, built-in rules answer.

To work on it: `npm run dev:api` and `npm run dev:web` (http://localhost:3100).

If you set `POSTGRES_PASSWORD`, also set `DATABASE_URL=postgres://krikbuzz:<password>@localhost:55432/krikbuzz` for local runs.

## Put it online

On any always-on Linux server with Docker, point a domain at it, set `SITE_ADDRESS` to that domain and `SITE_URL` to `https://` plus that domain in `.env`, and run:

```bash
docker compose --profile app up -d --build
BASE_URL=https://your-domain npm run test:contract
```

Ports 80 and 443 must be open, so remove `HTTP_PORT` and `HTTPS_PORT` from `.env` there if they are set. To try the same stack on your own machine, keep `SITE_ADDRESS=:80`, set `HTTP_PORT=8088`, and open http://localhost:8088.

To update a running site, use `npm run deploy`. It restarts one instance at a time, so the match does not pause and nobody misses a ball.

This starts two app instances, Postgres, Redis, a backup job, and Caddy, which gets the HTTPS certificate. Avoid hosts that sleep when idle: the match would stop.

## Backups

The `backup` service saves the database every six hours and keeps the last 28 copies (a week) in the `backups` volume. They are on the same server, so copy them elsewhere too. To list them and check that one can be restored, without touching the live data:

```bash
docker compose exec backup ls -l /backups
docker compose exec backup sh -c 'createdb restore_check && pg_restore -d restore_check /backups/slot-0.dump'
```

To go back to a copy, stop `api1` and `api2`, run `pg_restore --clean --if-exists -d krikbuzz /backups/<file>` in the same way, and start them again.

## Five-minute demo

1. Open the site on a laptop and a phone. Both show each ball together.
2. On the phone, sign up and call the next over. It locks at the first ball, then scores.
3. Log in as the admin on the laptop. In **Umpire's desk**, press **Wicket** and watch both screens.
4. Ask "sabse zyada run kisne banaye?" by voice. Then ask "what is his career average?" and see it refuse.
5. Put the phone in airplane mode and reload. The scorecard is still there. Wait 30 seconds and reconnect: "Recovered 12 missed balls".

## Tests

| Command | What it proves |
|---|---|
| `npm test` | Scoring rules, 10,000 simulated innings, prediction races, replay, recovery, chat, AI grounding |
| `npm run evals` | The AI: right answers, invented numbers (must be 0), chat moderation. Uses the keys in `.env` |
| `npm run test:contract` | The public API contract, against any address in `BASE_URL` |
| `npm run test:site` | The website in a real browser: phone, sideways phone, tablet and desktop. Needs Chrome or Edge, and `BASE_URL` |
| `npm run test:load` | Ball-to-fan delay. More fans: `node scripts/load.mjs 500 40` |

`npm test` needs `npm run infra` first. It makes its own databases and never touches the app's data.

## Measured results

On one laptop, with the full Docker setup:

| What | Result |
|---|---|
| Tests | 460 of 460 pass; the public contract passes 13 of 13; the website passes 18 of 18 in a real browser |
| 450 fans at once for 30 s, inside Docker's own network | 95% of balls arrive within 17 ms, slowest 24 ms, none missed |
| Killing the server that bowls | No ball missed or repeated, longest wait 2.8 s (normal is 2.5 s) |
| Postgres off for 12 s | Every page still opens, no ball missed, play resumes in about 3 s |
| Redis off for 8 s | Nothing noticed by fans: longest wait 2.5 s |
| A backup | Restored into an empty database without errors |
| Updating the live site | No ball missed or repeated, longest wait 2.5 s |
| AI questions | 34 of 34 right, 0 invented numbers |
| Chat filter test set | 84 of 84 right |
| Accessibility scan (axe), phone and desktop, both themes | 0 problems |

## How it works

See [docs/DESIGN.md](docs/DESIGN.md) for the plan, system design, database, API and decisions.
