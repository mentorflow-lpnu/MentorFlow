# Grafana analytics

← [Guides](README.md) · data: [schema/analytics.md](../schema/analytics.md) · code: `services/analytics/`, `infra/grafana/`

Two dashboards, linked to each other in their top bar:
- **MentorFlow · Analytics** — PRs, review wait, Resends, meeting attendance and student activity;
- **MentorFlow · Feedback** — the sprint feedback form: ratings, NPS, difficulty, trend, negative responses, open answers, contacts.

```mermaid
flowchart LR
  P[PR review] -->|pr_cards, events| DB[(Firestore)]
  R[Reminders] -->|meeting_occurrences, absences, events| DB
  F[Feedback form] -->|feedback| DB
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

Open http://localhost:3000 (admin / admin, or `GRAFANA_ADMIN_PASSWORD`) → **Dashboards → MentorFlow**. If port 3000 is taken, start with another one: `GRAFANA_PORT=3300 docker compose up -d`. On the first start Grafana installs the `pgollangi-firestore-datasource` plugin, so it takes a minute. The data source and the dashboard are provisioned from `infra/grafana/provisioning/`.

The dashboard is empty until the analytics workflow has run:
1. Import `workflows/mfAnalyticsRefresh.json` into n8n and publish it like the other workflows ([development.md](development.md)).
2. It runs every hour. To run it now: `POST /webhook/mentorflow/analytics/refresh` with the `X-MentorFlow-Secret` header, or **Execute workflow** in n8n.

Without n8n, `npm run analytics:refresh` runs the same code once from your machine with the key in `.env` and prints what it wrote. Without `DISCORD_BOT_TOKEN` attendance counts only the people the bot saw.

**Demo feedback.** `npm run feedback:demo` writes eight made-up responses over two sprints (`feedback/demo_1…8`, no Discord cards) and refreshes analytics, so every feedback panel has data; `npm run feedback:demo -- --remove` deletes them.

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
| Per week | PRs published and merged, Resends, absences at meetings | `analytics_weekly` |
| | Time to first review: average and longest | `analytics_weekly` |

**MentorFlow · Feedback**

| Row | Panel | Source |
|---|---|---|
| Summary | Responses · Anonymous % · Average rating · NPS · Negative · Task difficulty (donut) · last response and refresh time | `analytics_feedback_summary` |
| By criterion | Average per criterion (bars coloured red → green) | `analytics_feedback_criteria` |
| | How many gave 1…5 per criterion; 1 and 2 in red | `analytics_feedback_criteria` |
| Trend by sprint and by role | Average rating and NPS by sprint (time axis = sprint end) | `analytics_feedback_sprints` |
| | Sprints table with every criterion | `analytics_feedback_sprints` |
| | By role, every criterion | `analytics_feedback_roles` |
| Responses | Negative feedback: why, what to improve, comment | `analytics_feedback_negative` |
| | What to improve: latest open answers | `analytics_feedback_answers` |
| | Contacts: who agreed to be contacted and for what | `analytics_feedback_contacts` |

To put a "Open dashboard" button on negative feedback cards, set `feedback.dashboardUrl` ([settings.md](../schema/settings.md)) to the feedback dashboard address, e.g. `http://localhost:3000/d/mentorflow-feedback`.

Metric definitions are in [schema/analytics.md](../schema/analytics.md#definitions).

## Changing the dashboard

The dashboards are generated: edit `infra/grafana/build-dashboard.mjs` or `build-feedback-dashboard.mjs`, then `npm run grafana:build`. Changes made in the Grafana UI are not saved (the dashboard is provisioned).

FireQL limits to keep in mind:
- `select <fields> from <collection> order by <field> [desc] [limit N]` and simple `where`;
- no `GROUP BY`, `COUNT`, joins or Grafana time macros — compute in `services/analytics` instead;
- the time picker does not filter queries; the service keeps 35 days and 12 weeks;
- a selected field missing in a document fails the panel, so analytics documents always have every field;
- a column whose documents mix integers and doubles fails the panel ("internal server error"), so averages are written with `asDouble`;
- reserved words (`order`, `comment`, …) can't be used in `order by`, and a selected one comes back named with backticks.

## Access

Grafana is for the mentor. Change the admin password on the first login, or set `GRAFANA_ADMIN_PASSWORD`; don't expose port 3000 publicly without it.
