# Development

← [Guides](README.md)

## Code structure

```
services/
  common/          shared clients: Firestore REST, Discord REST, GitHub GraphQL, time, settings, events
  discord-router/  the Discord interactions entry point
  pr-review/       PR review (+ apps-script/ for the tasks sheet)
  reminders/       meeting reminders
  analytics/       hourly aggregation of events into analytics_* for Grafana
  mentor-panel/    the /mentor menu: meetings, templates, announcements, settings, access
  <service>/
    src/           logic (ES modules, no external dependencies)
    test/          unit tests (node:test)
    workflows.mjs  the n8n workflows of this service
scripts/           workflow build and helper scripts
test/support/      Firestore / Discord / GitHub mock
test/e2e/          end-to-end test on a real n8n
workflows/         built workflows for import into n8n (generated, don't edit by hand)
```

A new part is added as another `services/<name>/` folder with its own `workflows.mjs`; the build picks it up automatically.

## How workflows are built

- Workflows are thin: a trigger (Webhook or Schedule) → a Code node → Respond to Webhook when needed.
- All logic is in `src/*.js`. The build inlines a module with all its relative imports into the Code node. Only relative imports and `node:crypto` are allowed.
- External APIs are called from the Code node through `this.helpers.httpRequest` (`ctx.http` in the code); environment variables through `$env` (`ctx.env`).
- Equal top-level names in different modules of one workflow are not allowed: the build fails on them.

## Commands

| Command | What it does |
|---|---|
| `npm test` | unit tests of all services |
| `npm run e2e` | a real n8n with all workflows against the mocked Firestore, Discord and GitHub |
| `npm run build` | builds `workflows/*.json` from `services/*/workflows.mjs` |
| `npm start [-- --tunnel]` | local n8n with `.env` and all workflows; see [local-run.md](local-run.md) |
| `npm run test:meeting` | a test meeting in Firestore for checking reminders |
| `npm run env:firebase -- <key.json>` | writes `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT` (base64) into `.env` |
| `npm run firestore:check` | read-only check that the key works; document count per collection |
| `npm run grafana:build` | builds both Grafana dashboards in `infra/grafana/dashboards/` |
| `npm run feedback:demo [-- --remove]` | writes (or removes) demo feedback responses for the dashboard ([grafana.md](grafana.md)) |
| `docker compose [--profile tunnel] up -d` | n8n with every workflow + Grafana (+ ngrok) in Docker ([setup.md](setup.md)) |
| `npm run mentor:setup [-- --panel <channelId>]` | registers `/mentor`; with `--panel` also posts and pins "Open panel" ([guide](mentor-panel.md)) |

`npm run e2e` needs n8n 2.x and Node 24. Their paths are set with `N8N_BIN` and `N8N_NODE`.

## Environment

Copy `.env.example` to `.env`. What each part needs:

| Variable | Needed by |
|---|---|
| `DISCORD_BOT_TOKEN`, `DISCORD_BOT_ID` | posting and editing messages, editing deferred replies |
| `DISCORD_BOT_PUBLIC_KEY` | the router's signature check |
| `DISCORD_GUILD_ID` | `npm run mentor:setup`: the server to register `/mentor` on |
| `MENTOR_ROLE_ID`, `USER_ID` | mentor panel access (plus server administrators and `access`) |
| `GENERAL_CHANNEL_ID`, `MENTOR_PANEL_CHANNEL_ID` | defaults for General and mentor-panel until Settings sets them |
| `PR_REVIEW_CHANNEL_ID`, `MEETINGS_CHANNEL_ID` | where cards go, until `settings/main` sets them |
| `DEVELOPER_ROLE_ID`, `DEVOPS_ROLE_ID`, `STUDENT_QA_ID`, `STUDENT_QC_ID` | default label → role map for PR cards |
| `DEFAULT_PR_ROLE_ID` | the role mentioned when no label matches |
| `GITHUB_TOKEN` | PR lookup; fine-grained, read-only Pull requests, Issues, Metadata |
| `MF_TASKS_SECRET` | the tasks sheet event check; the same value goes into the Apps Script `CONFIG` |
| `MF_INTERNAL_URL`, `MF_INTERNAL_SECRET` | router → feature workflow calls |
| `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT` | Firestore in the cloud |
| `NGROK_DOMAIN` | the static ngrok domain for `npm start -- --tunnel` and the Docker tunnel |
| `NGROK_AUTHTOKEN` | the Docker tunnel only (`npm start` uses the ngrok config) |
| `MF_PUBLIC_URL` | the public address when it isn't the ngrok domain; calendar links |
| `N8N_PORT`, `GRAFANA_PORT`, `GRAFANA_ADMIN_PASSWORD` | Docker: host ports and the Grafana admin password |
| `FIRESTORE_URL`, `FIRESTORE_TOKEN` | the Firestore emulator only (`http://localhost:8080/v1`, `owner`); empty for the cloud |

`EVERYONE_ID` and `STUDENTS_ID` are not read by the current code.

### Firebase key

Firebase Console → Project settings → Service accounts → **Generate new private key** downloads a JSON file. Then:

```bash
npm run env:firebase -- "C:/Users/<you>/Downloads/<project>-xxxx.json"
```

The script checks the file, writes both variables into `.env` and prints nothing secret. Delete the downloaded file afterwards.

## n8n settings

n8n doesn't read `.env` by itself: the variables must be in the environment of the n8n process (`npm start` and the root `docker-compose.yml` both pass them). Besides `.env`, the Code nodes need:

- `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` — access to `$env`;
- `NODE_FUNCTION_ALLOW_BUILTIN=crypto` — Discord and Google signatures.

## Workflows

| ID | What it does | Trigger |
|---|---|---|
| `mfDiscordRouter` | Discord interactions entry point | Webhook `mentorflow/discord` |
| `mfPrTaskEvents` | tasks sheet event → PR card | Webhook `mentorflow/tasks` |
| `mfPrStateCheck` | card state, reactions, Resend after 12 h | every 10 min (+ Webhook `mentorflow/pr/check` for tests) |
| `mfPrInteractions` | the Resend button | Webhook `mentorflow/internal/pr` |
| `mfReminderTick` | reminders 30 and 5 min before, meeting start | every minute (+ Webhook `mentorflow/reminders/tick` for tests) |
| `mfReminderInteractions` | "I can't attend today", the status form, OK | Webhook `mentorflow/internal/mt` |
| `mfAnalyticsRefresh` | `analytics_*` collections for Grafana | every hour (+ Webhook `mentorflow/analytics/refresh` for tests) |
| `mfMentorPanel` | `/mentor` and every `menu:` button, select and form | Webhook `mentorflow/internal/menu` |
| `mfFeedbackIntake` | Google Form response → `feedback`, a card for very negative feedback | Webhook `mentorflow/feedback` (the Apps Script, secret in the body) |
| `mfCalendarPanel` | 🗓 Calendar export: role picker, link, New link (`cal:`) | Webhook `mentorflow/internal/cal` |
| `mfCalendarFeed` | the `.ics` subscription | Webhook **GET** `mentorflow/calendar?id=…&key=…` |
| `mfFeedbackMailing` | the form link to General on the sprint end date | every hour (+ Webhook `mentorflow/feedback/tick` for tests) |

The test webhooks require the `X-MentorFlow-Secret` header; a custom `now` is accepted only with `MF_ALLOW_NOW=true`.

## Importing into n8n

`npm start` and the Docker n8n do this automatically on every start. By hand:

For every file in `workflows/`:

```bash
n8n import:workflow --input=workflows/mfDiscordRouter.json
n8n publish:workflow --id=mfDiscordRouter
```
