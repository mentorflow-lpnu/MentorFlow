// The negative feedback card posted to the private mentor channel (Settings → Channels → Mentor feedback).
import { linkButton, row } from "../../common/src/discord.js";
import { CONSENT_LABELS, CRITERIA, DIFFICULTY_LABELS, OPEN_QUESTIONS } from "./feedback-form.js";

const RED = 0xed4245;
const ANSWER_MAX = 300;

const short = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const stamp = (d) => `<t:${Math.floor(new Date(d).getTime() / 1000)}:f>`;

export function negativeCard(doc, settings) {
  const ratings = CRITERIA.map(([key, label]) => `${doc[key] <= 2 ? "🔴" : "▫️"} ${label}: **${doc[key]}**`).join("\n");
  const answers = OPEN_QUESTIONS.filter(([key]) => doc[key]).map(([key, q]) => ({ name: q, value: short(doc[key], ANSWER_MAX) }));
  const fields = [
    { name: "Project · sprint", value: [doc.project, doc.sprint].filter(Boolean).join(" · ") || "not set", inline: true },
    { name: "Role", value: doc.role, inline: true },
    { name: "From", value: doc.name || "anonymous", inline: true },
    { name: `Ratings · average ${doc.average}`, value: ratings },
    { name: "Difficulty", value: DIFFICULTY_LABELS[doc.difficulty], inline: true },
    { name: "Recommend (0–10)", value: doc.nps === null ? "—" : String(doc.nps), inline: true },
    ...answers,
  ];
  if (doc.contact) fields.push({ name: `Contact (${CONSENT_LABELS[doc.contactConsent]})`, value: short(doc.contact, 200) });
  const url = settings.feedback?.dashboardUrl;
  return {
    embeds: [{
      title: "⚠️ Negative feedback",
      description: `${stamp(doc.submittedAt)} · ${doc.negativeReasons}`,
      color: RED,
      fields,
    }],
    components: url ? [row(linkButton("Open dashboard", url))] : [],
    allowed_mentions: { parse: [] },
  };
}
