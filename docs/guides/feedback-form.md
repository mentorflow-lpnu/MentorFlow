# Feedback form

← [Guides](README.md) · [feature 3](../features/03-feedback.md) · data: [schema/feedback.md](../schema/feedback.md) · code: `services/feedback/`

```mermaid
flowchart LR
  G[General: form link on the sprint end date] --> F[Google Form]
  F -->|Apps Script onFormSubmit| W[n8n: mfFeedbackIntake]
  W --> DB[(feedback)]
  W -->|very negative| C[card in mentor-panel]
  DB --> D[Grafana]
```

## Creating the form

The script creates the whole form itself: 4 sections, the rating grid, branching after "May we contact you?". Do it once, from the account that will own the form (the shared mentor account is best, so the form doesn't depend on one student).

1. https://script.google.com → **New project**, name it `MentorFlow feedback`.
2. Replace the contents of `Code.gs` with `services/feedback/apps-script/feedback-form.gs`.
3. Fill in `CONFIG`:
   - `webhookUrl` — `https://<public n8n address>/webhook/mentorflow/feedback` (locally: `https://<NGROK_DOMAIN>/webhook/mentorflow/feedback`);
   - `secret` — `MF_FEEDBACK_SECRET` from `.env`, or `MF_TASKS_SECRET` when `MF_FEEDBACK_SECRET` is empty;
   - `project` — the project name shown on the cards.
4. Select `setup` → **Run** → grant the permissions (Forms, external requests, triggers). The log shows two links:
   - **Edit the form** — the form in the editor, to check or restyle it;
   - **Google Form link** — the link with `{sprint}` in it.
5. `/mentor` → **Settings → Feedback**: paste the **Google Form link** (with `{sprint}`), the dashboard link, the threshold and the sprint end date.
6. **Settings → Channels**: General (the form is posted there) and mentor-panel (cards about negative feedback).

Running `setup` again doesn't create a second form: it reinstalls the trigger and prints the links again.

### What the script sets up

| Section | Questions |
|---|---|
| 1. About you | Role (required) · Full name (empty = anonymous) · Sprint (filled in by the link) |
| 2. Ratings | grid of 7 criteria × 1–5 (every row required) · Task difficulty (required) · Recommend 0–10 (optional) |
| 3. Open questions | 5 long answers, all optional |
| 4. Contact | May we contact you? (required): **No** submits the form, any **Yes…** opens the required "Email or Discord name" |

Email collection is off. On Google Workspace accounts the script also turns off "Restrict to users in the organisation"; on a personal account it is off anyway.

**The sprint field is visible.** Google Forms has no hidden fields, so the sprint is a short-text question that the link fills in, with the note "don't change it". If it comes empty or still says `{sprint}`, n8n uses the sprint end date from the settings.

Changing texts in the editor is safe: answers are matched by question, not by text. Adding or removing a question needs a change in the script and `services/feedback/src/feedback-form.js`. The choice texts (roles, difficulty, contact) live in the script's arrays as `[text, value]`: translate the text, keep the value.

## The sprint mailing

On the sprint end date (Settings → Feedback → Sprint end date), from 10:00 in the team time zone, `mfFeedbackMailing` posts to General:

> 📝 Sprint feedback — The sprint ending **2026-12-19** is over. How did it go? … **[Fill in the form]**

- `{sprint}` in the link becomes the sprint end date, so every response knows its sprint.
- Once per sprint (`feedback_mailings/<date>`). If n8n was off that day, it is posted the next day; later, never.
- **Settings → 📝 Send the feedback form** posts it right away (after a confirmation), for the sprint in the settings, or for today when there is no date. The schedule then skips that sprint.
- After the sprint, set the next end date.

## What happens to a response

1. The script sends the response to n8n right after submit.
2. n8n checks the secret and the response (7 ratings 1–5, difficulty), saves `feedback/<response ID>`.
3. **Very negative** — average ≤ the threshold from the settings (2 by default) or Team / Mentor / Project overall = 1 — gives a card in the private mentor channel (Settings → Channels → **Mentor feedback**, e.g. `#feedback`): date, project and sprint, role, name or "anonymous", the 7 ratings (🔴 for 1–2), difficulty, NPS, the open answers (long ones shortened to 300 characters), the contact if allowed, and the **Open dashboard** button when the dashboard link is set.
4. Without that channel the response is still saved; the `feedback_card_failed` event says why there is no card.

The participant's contact is stored only after a "Yes…": after "No" any contact is dropped.

## Checking

| Check | How |
|---|---|
| the trigger works | submit the form once → an execution of `mfFeedbackIntake` in n8n and a `feedback` document in Firestore |
| the card | a test response with Mentor = 1 → a card in mentor-panel |
| resend | `sendLastResponse` in the script → the log shows `200 {"id":"…","duplicate":true}`, no second card |
| n8n was offline | `resendAll` → every response missing in Firestore is saved, the rest are skipped |
| the mailing now | `POST /webhook/mentorflow/feedback/tick` with `X-MentorFlow-Secret`; with `MF_ALLOW_NOW=true` the body `{"now":"2026-12-19T08:00:00Z"}` pretends it is that time |

n8n answers every send with the result, and the script logs it (**Executions** of the Apps Script project):

| Log line | Meaning |
|---|---|
| `200 {"id":"…","negative":false,"card":false}` | saved |
| `200 {"id":"…","negative":true,"card":true}` | saved, the card is posted |
| `200 {…,"cardError":"…"}` | saved without a card: no Mentor feedback channel or a Discord error |
| `400 {"error":"Team: a rating from 1 to 5 is required"}` | not saved: the response doesn't match the form (a question was changed) |
| `403 {"error":"bad secret"}` | `CONFIG.secret` doesn't match `.env` |
| `404` | the workflow is not published or the address is wrong |

Test responses stay in Firestore and on the dashboard: delete them in the Firebase console (`feedback` collection) after checking.
