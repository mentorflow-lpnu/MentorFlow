# Grafana analytics

← [Guides](README.md) · data: [schema/analytics.md](../schema/analytics.md) · code: `services/analytics/`, `infra/grafana/`

The **MentorFlow · Analytics** dashboard shows PRs, review wait, meeting attendance and student activity.

```mermaid
flowchart LR
  P[PR review] -->|pr_cards, events| DB[(Firestore)]
  R[Reminders] -->|meeting_occurrences, absences, events| DB
  DB --> A[n8n: mfAnalyticsRefresh, hourly]
  D[Discord member list] --> A
  A -->|analytics_*| DB
  DB -->|FireQL plugin| G[Grafana]
```

## Run

Requirements: Docker, a `.env` with `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT` ([firebase.md](firebase.md)).

```bash
cd infra/grafana
docker compose up -d
```

Open http://localhost:3000 (admin / admin, or `GRAFANA_ADMIN_PASSWORD`) → **Dashboards → MentorFlow → MentorFlow · Analytics**. On the first start Grafana installs the `pgollangi-firestore-datasource` plugin, so it takes a minute. The data source and the dashboard are provisioned from `infra/grafana/provisioning/`.

The dashboard is empty until the analytics workflow has run:
1. Import `workflows/mfAnalyticsRefresh.json` into n8n and publish it like the other workflows ([development.md](development.md)).
2. It runs every hour. To run it now: `POST /webhook/mentorflow/analytics/refresh` with the `X-MentorFlow-Secret` header, or **Execute workflow** in n8n.

Without n8n, `npm run analytics:refresh` runs the same code once from your machine with the key in `.env` and prints what it wrote. Without `DISCORD_BOT_TOKEN` attendance counts only the people the bot saw.

For attendance by roles the bot needs **Server Members Intent** (Developer Portal → Bot → Privileged Gateway Intents). Without it attendance counts only the people the bot saw.

## Panels

| Row | Panel | Source |
|---|---|---|
| Last 7 days | PRs published · PRs merged · Average review wait · Meeting attendance · Waiting for review now · Active people | `analytics_summary` |
| Pull requests | PRs per day: published, merged, closed, changes requested | `analytics_daily` |
| | Review wait per day: average and longest; red zone over 24 h | `analytics_daily` |
| | Waiting for review: PR, author, task, hours, resends; the title opens the PR | `analytics_queue` |
| Meetings | Attendance per meeting | `analytics_meetings` |
| | Meetings of the last 5 weeks: expected, present, absent, attendance | `analytics_meetings` |
| Students | Activity this week, sorted by score | `analytics_people` |
| | Weekly trend over 12 weeks | `analytics_weekly` |

Metric definitions are in [schema/analytics.md](../schema/analytics.md#definitions).

## Changing the dashboard

The dashboard is generated: edit `infra/grafana/build-dashboard.mjs`, then `npm run grafana:build`. Changes made in the Grafana UI are not saved (the dashboard is provisioned).

FireQL limits to keep in mind:
- `select <fields> from <collection> order by <field> [desc] [limit N]` and simple `where`;
- no `GROUP BY`, `COUNT`, joins or Grafana time macros — compute in `services/analytics` instead;
- the time picker does not filter queries; the service keeps 35 days and 12 weeks;
- a selected field missing in a document fails the panel, so analytics documents always have every field.

## Access

Grafana is for the mentor. Change the admin password on the first login, or set `GRAFANA_ADMIN_PASSWORD`; don't expose port 3000 publicly without it.
