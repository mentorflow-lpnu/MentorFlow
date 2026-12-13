# `settings`

← [Schemas](README.md) · [feature 4](../features/04-mentor-panel.md)

> [!NOTE]
> **Approved** (mentor panel, 2026-12-04). Written by **Settings** in the panel. The `feedback` fields below are what the panel edits; the feedback part may add more and must describe them here.

A single document **`settings/main`** with all bot settings. Missing fields fall back to the defaults in `services/common/src/settings.js`, so the document may be empty or partial.

| Field | Type | Default | Read by |
|---|---|---|---|
| `channels.prReview` | string | `PR_REVIEW_CHANNEL_ID` | PR review |
| `channels.meetings` | string | `MEETINGS_CHANNEL_ID` | reminders |
| `channels.general` | string | `GENERAL_CHANNEL_ID` | mentor panel (announcements), feedback |
| `channels.mentorPanel` | string | `MENTOR_PANEL_CHANNEL_ID` | shown as **Mentor feedback** in Settings: a private channel only the mentor and the bot see, e.g. `#feedback`; negative feedback cards go there |
| `pr.tasksSheetUrl` | string | — | mentor panel (a link for people); the sheet itself sends events through Apps Script |
| `pr.labelRoles` | map<string, string> | `dev`, `devops`, `qa`, `qc` → `DEVELOPER_ROLE_ID`, `DEVOPS_ROLE_ID`, `STUDENT_QA_ID`, `STUDENT_QC_ID` | PR review: GitHub label → Discord role ID; label case is ignored; stored entries are added to the defaults |
| `pr.defaultRoleIds` | array<string> | `DEFAULT_PR_ROLE_ID` | PR review: roles when no label matches |
| `pr.resendAfterHours` | integer | `12` | PR review |
| `pr.emojis` | map | `{ approved: "✅", merged: "🟣", changesRequested: "🔁" }` | PR review |
| `meetings.reminders` | array<integer> | `[30, 5]` | reminders |
| `meetings.timezone` | string | `Europe/Kyiv` | reminders, calendar export |
| `feedback.formUrl` | string | — | feedback: the Google Form link; `{sprint}` (or `%7Bsprint%7D`) in it is replaced by the sprint end date ([feedback-form.md](../guides/feedback-form.md)) |
| `feedback.dashboardUrl` | string | — | feedback: the dashboard link on negative feedback cards |
| `feedback.negativeAverage` | number | `2` | feedback: a response is negative when its average ≤ this |
| `feedback.sprintEndDate` | string `YYYY-MM-DD` | — | feedback: the day the form is sent |

```json
{
  "channels": { "prReview": "<id>", "meetings": "<id>" },
  "pr": { "labelRoles": { "dev": "<id>", "design": "<id>" }, "defaultRoleIds": ["<id>"], "resendAfterHours": 12 },
  "meetings": { "reminders": [30, 5], "timezone": "Europe/Kyiv" }
}
```

The panel writes a whole top-level section at a time (`channels`, `pr`, `meetings`, `feedback`) and only with values the mentor set; defaults are never copied into the document. Removing a label in the panel removes only a stored one — the `.env` labels stay as defaults.

**Written by:** mentor panel (Settings). **Read by:** all parts.
