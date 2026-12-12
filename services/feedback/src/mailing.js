// Sending the feedback form link to General: on the sprint end date (feedbackTick) or from the mentor panel.
import { linkButton, row } from "../../common/src/discord.js";
import { logEvent } from "../../common/src/events.js";

const FORM_COLOR = 0x5865f2;

// the form link from the settings with the sprint put in: the Apps Script prints a prefilled link with a {sprint} placeholder
export function formLink(formUrl, sprint) {
  return formUrl.replace(/\{sprint\}|%7Bsprint%7D/gi, encodeURIComponent(sprint));
}

export function formMessage(url, sprint) {
  return {
    embeds: [{
      title: "📝 Sprint feedback",
      description: [
        `The sprint${sprint ? ` ending **${sprint}**` : ""} is over. How did it go? The form takes about 3 minutes.`,
        "Leave the name empty to stay anonymous: the mentor sees only the answers.",
      ].join("\n"),
      color: FORM_COLOR,
    }],
    components: [row(linkButton("Fill in the form", url))],
    allowed_mentions: { parse: [] },
  };
}

// p: { fs, discord, settings, now }; sprint: the sprint end date; by: "schedule" or "panel"
export async function postFeedbackForm(p, sprint, by) {
  const formUrl = p.settings.feedback?.formUrl;
  if (!formUrl) return { error: "The Google Form link is not set (Settings → Feedback)." };
  const channelId = p.settings.channels.general;
  if (!channelId) return { error: "The General channel is not set (Settings → Channels)." };
  const url = formLink(formUrl, sprint);
  const msg = await p.discord.postMessage(channelId, formMessage(url, sprint));
  await p.fs.set(`feedback_mailings/${mailingId(sprint)}`, { sprint, channelId, messageId: msg.id, url, sentAt: p.now, by });
  await logEvent(p.fs, "feedback", "feedback_form_sent", { sprint, by }, p.now);
  return { sent: true, channelId, messageId: msg.id, url };
}

export const mailingId = (sprint) => (sprint || "no-sprint").replace(/[^\w-]/g, "_");
