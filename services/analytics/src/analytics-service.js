import { asDouble, createFirestore } from "../../common/src/firestore.js";
import { loadSettings } from "../../common/src/settings.js";
import { addDays, localDate, zonedToUtc } from "../../common/src/time.js";
import { aggregate, knownNames, LOOKBACK_BUFFER_DAYS, mondayOf, WINDOW_WEEKS } from "./aggregate.js";
import { feedbackAggregate } from "./feedback-aggregate.js";

// Collections this part owns; see docs/schema/analytics.md.
export const ANALYTICS_COLLECTIONS = {
  daily: "analytics_daily",
  weekly: "analytics_weekly",
  meetings: "analytics_meetings",
  people: "analytics_people",
  queue: "analytics_queue",
  summary: "analytics_summary",
  feedbackCriteria: "analytics_feedback_criteria",
  feedbackSprints: "analytics_feedback_sprints",
  feedbackRoles: "analytics_feedback_roles",
  feedbackNegative: "analytics_feedback_negative",
  feedbackAnswers: "analytics_feedback_answers",
  feedbackContacts: "analytics_feedback_contacts",
  feedbackSummary: "analytics_feedback_summary",
};

function stableJson(value) {
  if (value && typeof value === "object" && "$double" in value) return JSON.stringify(value.$double);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}

// Writes `docs` into `collection` and deletes the documents that are no longer produced.
// Unchanged documents are skipped to stay within the Firestore free-tier write quota.
export async function syncCollection(fs, collection, docs) {
  const existing = new Map((await fs.query(collection, [])).map((d) => [d.id, d]));
  let written = 0, deleted = 0;
  for (const { id, ...data } of docs) {
    const prev = existing.get(id);
    existing.delete(id);
    if (prev) {
      const { id: _ignored, ...prevData } = prev;
      if (stableJson(prevData) === stableJson(data)) continue;
    }
    await fs.set(`${collection}/${id}`, data);
    written++;
  }
  for (const id of existing.keys()) {
    await fs.delete(`${collection}/${id}`);
    deleted++;
  }
  return { written, deleted };
}

// Server members with their roles, to know who a role-based meeting expected.
// Needs the Server Members Intent; on any failure returns null and attendance falls back.
// The list is current, so a member who left the server no longer counts for past meetings.
export async function fetchMembers(ctx, channelId) {
  if (!channelId) return null;
  const base = (ctx.env.DISCORD_API_URL || "https://discord.com/api/v10").replace(/\/$/, "");
  const get = async (path) => {
    const res = await ctx.http({
      method: "GET", url: `${base}${path}`, json: true,
      headers: { Authorization: `Bot ${ctx.env.DISCORD_BOT_TOKEN || ""}` },
      returnFullResponse: true, ignoreHttpStatusErrors: true,
    });
    if (res.statusCode >= 300) throw new Error(`Discord GET ${path}: ${res.statusCode}`);
    return res.body;
  };
  try {
    const guildId = (await get(`/channels/${channelId}`)).guild_id;
    if (!guildId) return null;
    const members = [];
    let after = "0";
    for (let page = 0; page < 10; page++) {
      const batch = await get(`/guilds/${guildId}/members?limit=1000&after=${after}`);
      for (const m of batch) {
        if (m.user?.bot) continue;
        // @everyone has the guild ID as its role ID and is not listed in member roles
        members.push({ id: m.user.id, name: m.nick || m.user.global_name || m.user.username || m.user.id, roles: [...(m.roles ?? []), guildId] });
      }
      if (batch.length < 1000) break;
      after = batch.at(-1).user.id;
    }
    return members;
  } catch {
    return null;
  }
}

export async function runAnalytics(ctx) {
  const fs = createFirestore(ctx);
  const settings = await loadSettings(fs, ctx.env);
  const timezone = settings.meetings.timezone;
  const now = new Date(ctx.now);
  const today = localDate(now, timezone).iso;
  const since = addDays(mondayOf(today), -7 * (WINDOW_WEEKS - 1) - LOOKBACK_BUFFER_DAYS);

  const [events, occurrences, absences, cards] = [
    await fs.query("events", [["at", ">=", zonedToUtc(since, "00:00", timezone)]]),
    await fs.query("meeting_occurrences", [["date", ">=", since]]),
    await fs.query("absences", [["date", ">=", since]]),
    await fs.query("pr_cards", [["active", "==", true]]),
  ];

  const members = await fetchMembers(ctx, settings.channels.meetings);
  const names = knownNames(absences, members);

  const result = aggregate({
    events, occurrences, absences, cards, members, names, now, timezone,
    resendAfterHours: settings.pr.resendAfterHours,
  });

  const report = {};
  report.daily = await syncCollection(fs, ANALYTICS_COLLECTIONS.daily, result.daily);
  report.weekly = await syncCollection(fs, ANALYTICS_COLLECTIONS.weekly, result.weekly);
  report.meetings = await syncCollection(fs, ANALYTICS_COLLECTIONS.meetings, result.meetings);
  report.people = await syncCollection(fs, ANALYTICS_COLLECTIONS.people, result.people);
  report.queue = await syncCollection(fs, ANALYTICS_COLLECTIONS.queue, result.queue);
  const { id: _summaryId, ...summary } = result.summary;
  await fs.set(`${ANALYTICS_COLLECTIONS.summary}/current`, summary);

  // feedback: every response (a team writes tens per sprint), see the feedback dashboard
  const feedback = await fs.query("feedback", []);
  const fb = feedbackAggregate(feedback, now);
  // averages are stored as doubles (see asDouble); counts, NPS and percents stay integers
  const RATING_FIELDS = ["average", "processes", "architecture", "taskInterest", "growth", "team", "mentor", "overall"];
  const doubles = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, RATING_FIELDS.includes(k) && typeof v === "number" ? asDouble(v) : v])));
  for (const key of ["criteria", "sprints", "roles", "negative"]) fb[key] = doubles(fb[key]);
  [fb.summary] = doubles([fb.summary]);
  report.feedbackCriteria = await syncCollection(fs, ANALYTICS_COLLECTIONS.feedbackCriteria, fb.criteria);
  report.feedbackSprints = await syncCollection(fs, ANALYTICS_COLLECTIONS.feedbackSprints, fb.sprints);
  report.feedbackRoles = await syncCollection(fs, ANALYTICS_COLLECTIONS.feedbackRoles, fb.roles);
  report.feedbackNegative = await syncCollection(fs, ANALYTICS_COLLECTIONS.feedbackNegative, fb.negative);
  report.feedbackAnswers = await syncCollection(fs, ANALYTICS_COLLECTIONS.feedbackAnswers, fb.answers);
  report.feedbackContacts = await syncCollection(fs, ANALYTICS_COLLECTIONS.feedbackContacts, fb.contacts);
  await fs.set(`${ANALYTICS_COLLECTIONS.feedbackSummary}/current`, fb.summary);

  return {
    read: { events: events.length, occurrences: occurrences.length, absences: absences.length, cards: cards.length, members: members ? members.length : null, feedback: feedback.length },
    report,
    summary: { ...summary, updatedAt: summary.updatedAt.toISOString() },
  };
}
