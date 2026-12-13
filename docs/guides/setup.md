# Setting up the environment from scratch

← [Guides](README.md)

Everything MentorFlow needs, in order, for someone who has only the repository. At the end the bot answers in Discord, the tasks sheet and the feedback form post to n8n, and Grafana shows both dashboards.

```mermaid
flowchart LR
  subgraph PC["docker compose (this computer or a server)"]
    N[n8n: 12 workflows] --- G[Grafana: 2 dashboards]
    T[ngrok tunnel]
  end
  D[Discord] -->|interactions| T --> N
  S[Tasks sheet / feedback form Apps Script] --> T
  C[Google Calendar] -->|.ics| T
  N <-->|REST| F[(Firestore)]
  G -->|FireQL plugin| F
  N -->|bot API| D
```

Requirements: [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose v2.20+), Node.js 20+ for the helper scripts, a Google account for Firebase and the Apps Scripts, a Discord server where you are an administrator.

## 1. Repository and `.env`

```powershell
git clone https://github.com/mentorflow-lpnu/MentorFlow.git
cd MentorFlow
copy .env.example .env
```

`.env` is filled in during the next steps; every variable is described in [development.md](development.md#environment). Keep it out of git and chats (it is in `.gitignore`).

For `MF_TASKS_SECRET` and `MF_INTERNAL_SECRET` use any long random strings, for example:

```powershell
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

## 2. Firebase

Create the Firestore database, deploy the rules and put the service account key into `.env` as in [firebase.md](firebase.md):

```powershell
npm run env:firebase -- "C:/Users/<you>/Downloads/<project>-xxxx.json"
npm run firestore:check
```

"Firestore is reachable and the key works." means this step is done.

## 3. The Discord application

1. [Developer Portal](https://discord.com/developers/applications) → **New Application**.
2. **General Information**: Application ID → `DISCORD_BOT_ID`, Public Key → `DISCORD_BOT_PUBLIC_KEY`.
3. **Bot** → **Reset Token** → `DISCORD_BOT_TOKEN`. On the same page, **Privileged Gateway Intents** → turn on **Server Members Intent** (attendance by roles, people by name in the mentor panel).
4. Invite the bot. Open this address with your Application ID instead of `<id>`:

   ```
   https://discord.com/oauth2/authorize?client_id=<id>&scope=bot%20applications.commands&permissions=224320
   ```

   `224320` = View Channels, Send Messages, Embed Links, Read Message History, Add Reactions, Manage Messages (pinning the panel message) and Mention Everyone (mentioning roles that are not mentionable). If the server settings list a separate **Pin Messages** permission, give it to the bot's role too.
5. In Discord turn on **User Settings → Advanced → Developer Mode**, then right-click → **Copy ID** to fill in `DISCORD_GUILD_ID` (the server), `USER_ID` (you), `MENTOR_ROLE_ID`, the student role IDs and the channel IDs. The channels can be changed later in `/mentor` → Settings.

The **Interactions Endpoint URL** is set in step 5, once n8n is reachable.

## 4. Public HTTPS address

Discord, the Apps Scripts and calendar subscriptions need to reach n8n over HTTPS. The project uses a free ngrok account, which gives one permanent domain:

1. Sign up at https://dashboard.ngrok.com/signup.
2. **Domains** → your free static domain → `NGROK_DOMAIN=<name>.ngrok-free.app` (or `.ngrok-free.dev`).
3. **Your Authtoken** → `NGROK_AUTHTOKEN=<token>`.

On a server with its own domain and HTTPS, skip ngrok: put the address into `MF_PUBLIC_URL` (e.g. `https://mentorflow.example.org`) and proxy it to port 5678.

## 5. Start everything

```powershell
docker compose --profile tunnel up -d
```

The first start downloads the images and installs the Grafana Firestore plugin, so it takes a few minutes. The n8n container imports and publishes every workflow from `workflows/` on each start; check it with:

```powershell
docker compose logs n8n
```

It should print `MentorFlow: 12 workflows imported and published`. Then:

| What | Where |
|---|---|
| n8n editor | http://localhost:5678 (asks to create a local owner account on the first visit) |
| Grafana | http://localhost:3000, admin / admin (or `GRAFANA_ADMIN_PASSWORD`) → Dashboards → MentorFlow |
| Discord endpoint | `https://<NGROK_DOMAIN>/webhook/mentorflow/discord` |
| Tasks sheet webhook | `https://<NGROK_DOMAIN>/webhook/mentorflow/tasks` |
| Feedback form webhook | `https://<NGROK_DOMAIN>/webhook/mentorflow/feedback` |

Ports already taken? `N8N_PORT` and `GRAFANA_PORT` in `.env` change the host ports (5678 and 3000).

Check the public address: a POST without a Discord signature must be refused with 401:

```powershell
curl.exe -s -o NUL -w "%{http_code}" -X POST -d "{}" https://<NGROK_DOMAIN>/webhook/mentorflow/discord
```

## 6. Connect the outside pieces

1. **Discord:** Developer Portal → General Information → **Interactions Endpoint URL** = the Discord endpoint → **Save Changes**. Discord checks it at once, so the containers must be running.
2. **`/mentor`:** create a private channel for the mentor role and the bot, e.g. `#feedback`. `npm run mentor:setup -- --panel <its ID>` registers the command and pins "Open panel" there ([mentor-panel.md](mentor-panel.md)). In `/mentor` → Settings → Channels set **Meetings** to the meetings channel (reminders go there unless a meeting picks its own) and **Mentor feedback** to the private channel, so negative feedback cards are not seen by students.
3. **Tasks sheet:** its Apps Script `CONFIG.webhookUrl` = the tasks sheet webhook, `secret` = `MF_TASKS_SECRET` → run `install` ([tasks-sheet.md](tasks-sheet.md)).
4. **Feedback form:** create it with its Apps Script ([feedback-form.md](feedback-form.md)), set the sprint end date in `/mentor` → Settings.
5. **Grafana:** change the admin password on the first login. Optionally `npm run feedback:demo` fills the feedback dashboard with removable demo responses ([grafana.md](grafana.md)).

## Every day

| Task | Command |
|---|---|
| start / stop | `docker compose --profile tunnel up -d` · `docker compose --profile tunnel down` |
| after `git pull` (new or changed workflows) | `docker compose restart n8n` |
| after changing code in `services/` | `npm run build`, then `docker compose restart n8n` |
| logs | `docker compose logs -f n8n` · `docker compose logs ngrok` |
| analytics now | `npm run analytics:refresh` |

The containers restart with Docker. Data lives in Firestore; the volumes keep only n8n's own database (execution history, the editor account) and Grafana's settings, so `docker compose down -v` is safe.

Without Docker, `npm start -- --tunnel` runs the same n8n and workflows directly on Windows ([local-run.md](local-run.md)); Grafana alone: `docker compose up -d grafana`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Discord: "The specified interactions endpoint URL could not be verified" | the containers aren't running, the tunnel is down (`docker compose logs ngrok`), or `DISCORD_BOT_PUBLIC_KEY` is wrong |
| ngrok: `ERR_NGROK_4018` / authentication failed | `NGROK_AUTHTOKEN` is empty or wrong |
| ngrok: the domain is already online | another tunnel uses it (`npm start -- --tunnel` on another computer); stop it |
| "This interaction failed" in Discord | `docker compose logs n8n`; usually a missing `.env` value or the Firebase key |
| Grafana panels "No data" | run `npm run analytics:refresh`; the plugin is installed on the first start, so wait a minute |
| `/mentor` doesn't appear | `npm run mentor:setup`; with `DISCORD_GUILD_ID` empty a global command takes up to an hour |
