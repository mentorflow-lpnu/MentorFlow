# `feedback`, `feedback_mailings`

← [Schemas](README.md) · [feature 3](../features/03-feedback.md) · code: `services/feedback/`

## `feedback`

One response of the sprint feedback form. Written by `mfFeedbackIntake` from the Google Form's Apps Script ([feedback-form.md](../guides/feedback-form.md)); the form is never stored anywhere else in n8n.

**Document ID:** the Google Form response ID (`2_ABaOnu…`). A response sent again (`sendLastResponse`, `resendAll`) has the same ID and is skipped, so it never gets a second card.

**Every field is always present** (empty string, `null` or `0` instead of a missing value), so Grafana queries never fail on a missing field.

| Field | Type | Description |
|---|---|---|
| `submittedAt` | timestamp | when the participant submitted the form |
| `receivedAt` | timestamp | when n8n saved it |
| `project` | string | `CONFIG.project` of the Apps Script; `""` if not set |
| `sprint` | string | from the form link (the sprint end date `YYYY-MM-DD`); without it, `settings.feedback.sprintEndDate` at the moment of saving, or `""` |
| `role` | string | `Developer`, `Designer`, `QA`, `QC`, `DevOps`, `Architect`, `Other` (an unknown value becomes `Other`) |
| `name` | string | the full name, `""` when not given |
| `anonymous` | boolean | `true` when there is neither a name nor a contact |
| `processes`, `architecture`, `taskInterest`, `growth`, `team`, `mentor`, `overall` | integer 1–5 | the seven ratings |
| `average` | number | the average of the seven ratings, 2 decimals |
| `difficulty` | string | `easy`, `ok` (just right), `hard` |
| `nps` | integer 0–10 or `null` | "Would you recommend…"; `null` when skipped |
| `liked`, `improveProject`, `improveProcesses`, `ideas`, `comment` | string | the open answers (≤ 2000 characters each), `""` when skipped |
| `contactConsent` | string | `no`, `discuss`, `offers`, `both` |
| `contact` | string | email or Discord name; always `""` when `contactConsent` is `no` |
| `negative` | boolean | very negative feedback (rules below) |
| `negativeReasons` | string | why, e.g. `average 1.86 ≤ 2; Mentor = 1`; `""` when not negative |
| `cardMessageId` | string | the card in the private mentor channel (Mentor feedback in Settings); `""` when there is no card |

**Very negative** — at least one of:
- `average` ≤ `settings.feedback.negativeAverage` (default 2);
- `team`, `mentor` or `overall` = 1.

The thresholds are read at the moment of saving; changing them later doesn't re-mark old responses.

```json
{ "submittedAt": "2026-12-19T09:29:00Z", "receivedAt": "2026-12-19T09:29:02Z",
  "project": "MentorFlow", "sprint": "2026-12-19", "role": "QA", "name": "", "anonymous": true,
  "processes": 2, "architecture": 3, "taskInterest": 2, "growth": 2, "team": 3, "mentor": 1, "overall": 2,
  "average": 2.14, "difficulty": "hard", "nps": 3,
  "liked": "", "improveProject": "", "improveProcesses": "More reviews", "ideas": "", "comment": "",
  "contactConsent": "no", "contact": "",
  "negative": true, "negativeReasons": "Mentor = 1", "cardMessageId": "1449…" }
```

**Written by:** feedback (`mfFeedbackIntake`). **Read by:** analytics and Grafana (the feedback dashboard).

**Queries:** none yet; the dashboard will read by `submittedAt` and `sprint` (single-field indexes, created automatically).

**Access:** only the mentor sees the answers — through the dashboard and the cards in the private mentor channel (e.g. `#feedback`). Participants never see each other's responses.

## `feedback_mailings`

One document per sprint whose form was posted to General, so the form is posted once per sprint.

**Document ID:** the sprint (`2026-12-19`), with characters other than letters, digits, `_` and `-` replaced by `_`.

| Field | Type | Description |
|---|---|---|
| `sprint` | string | the sprint end date |
| `channelId` | string | General at the moment of sending |
| `messageId` | string | the posted message |
| `url` | string | the form link with the sprint filled in |
| `sentAt` | timestamp | when it was posted |
| `by` | string | `schedule` (on the sprint end date) or `panel` (the mentor pressed "Send the feedback form") |

**Written by:** feedback (`mfFeedbackMailing`) and the mentor panel (Settings → Send the feedback form). **Read by:** feedback, to skip a sprint that already has its form.
