// Feature 3: feedback intake from the Google Form, the negative feedback card and the sprint form mailing.
import { createDiscord } from "../../common/src/discord.js";
import { createFirestore } from "../../common/src/firestore.js";
import { loadSettings } from "../../common/src/settings.js";
import { logEvent } from "../../common/src/events.js";
import { addDays, localDate, zonedToUtc } from "../../common/src/time.js";
import { normalizeFeedback } from "./feedback-form.js";
import { negativeCard } from "./feedback-card.js";
import { mailingId, postFeedbackForm } from "./mailing.js";

// the form is posted on the sprint end date from this local time; a day missed while n8n was off is caught up the next day
export const MAILING_TIME = "10:00";

const formSecret = (env) => env.MF_FEEDBACK_SECRET || env.MF_TASKS_SECRET;

// body: the Apps Script payload { secret, responseId, submittedAt, role, name, sprint, ratings, difficulty, nps, answers, consent, contact }
export async function handleFeedback(ctx, body) {
  const secret = formSecret(ctx.env);
  if (!secret || body?.secret !== secret) return { error: "bad secret" };
  const now = new Date(ctx.now);
  const fs = createFirestore(ctx);
  const settings = await loadSettings(fs, ctx.env);

  const { doc, errors } = normalizeFeedback(body, now, settings);
  if (errors) {
    await logEvent(fs, "feedback", "feedback_rejected", { errors: errors.join("; ") }, now);
    return { error: errors.join("; ") };
  }
  // the script can resend a response (testLastResponse): keep the first one and its card
  if (await fs.get(`feedback/${doc.id}`)) return { id: doc.id, duplicate: true };

  let cardError = null;
  if (doc.negative) {
    const channelId = settings.channels.mentorPanel;
    if (!channelId) cardError = "no Mentor feedback channel in Settings → Channels";
    else {
      try {
        doc.cardMessageId = (await createDiscord(ctx).postMessage(channelId, negativeCard(doc, settings))).id;
      } catch (err) {
        cardError = String(err.message).slice(0, 300);
      }
    }
  }
  const { id, ...data } = doc;
  await fs.set(`feedback/${id}`, data);
  await logEvent(fs, "feedback", "feedback_received", {
    feedbackId: id, sprint: doc.sprint, role: doc.role, average: doc.average, negative: doc.negative, anonymous: doc.anonymous,
  }, now);
  if (cardError) await logEvent(fs, "feedback", "feedback_card_failed", { feedbackId: id, error: cardError }, now);
  return { id, negative: doc.negative, card: Boolean(doc.cardMessageId), ...(cardError ? { cardError } : {}) };
}

// runs every hour: posts the form to General once per sprint end date
export async function feedbackTick(ctx) {
  const now = new Date(ctx.now);
  const fs = createFirestore(ctx);
  const settings = await loadSettings(fs, ctx.env);
  const end = settings.feedback?.sprintEndDate;
  if (!end) return { skipped: "no sprint end date" };
  const tz = settings.meetings.timezone;
  const today = localDate(now, tz).iso;
  if (today < end || today > addDays(end, 1)) return { skipped: `not the sprint end (${end})` };
  if (now < zonedToUtc(end, MAILING_TIME, tz)) return { skipped: `waiting for ${MAILING_TIME}` };
  if (await fs.get(`feedback_mailings/${mailingId(end)}`)) return { skipped: "already sent" };
  return postFeedbackForm({ fs, discord: createDiscord(ctx), settings, now }, end, "schedule");
}
