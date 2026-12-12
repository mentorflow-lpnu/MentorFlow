// Calendar export (feature 4): the `cal:` screens of the mentor menu and the .ics subscription webhook.
// A link is one document calendars/<roleId | all> with a random key; the same link stays valid until "New link".
import crypto from "node:crypto";
import { createDiscord, ephemeral, interactionUser } from "../../common/src/discord.js";
import { createFirestore } from "../../common/src/firestore.js";
import { loadSettings } from "../../common/src/settings.js";
import { logEvent } from "../../common/src/events.js";
import { addDays, localDate } from "../../common/src/time.js";
import { occurrencesBetween } from "../../reminders/src/schedule.js";
import { hasPanelAccess, NO_ACCESS } from "../../mentor-panel/src/access.js";
import { backBtn, bar, btn, roleSelect, screen, Style, toResponse } from "../../mentor-panel/src/ui.js";
import { buildIcs } from "./ics.js";

export const PAST_DAYS = 30, FUTURE_DAYS = 120;
const ALL = "all";

const newKey = () => crypto.randomBytes(18).toString("base64url");

// constant-time comparison of two keys
function sameKey(a, b) {
  a = String(a ?? ""); b = String(b ?? "");
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// the public n8n address: MF_PUBLIC_URL, or WEBHOOK_URL that `npm start -- --tunnel` sets
export function publicBase(env) {
  const base = env.MF_PUBLIC_URL || env.WEBHOOK_URL || "";
  return base.replace(/\/+$/, "").replace(/\/webhook$/, "");
}

export const calendarLink = (env, cal) =>
  `${publicBase(env)}/webhook/mentorflow/calendar?id=${encodeURIComponent(cal.id)}&key=${encodeURIComponent(cal.key)}`;

function pickScreen(notes = "") {
  return screen("🗓 Calendar export", [
    notes ? `⚠️ ${notes}\n` : "",
    "Pick a role to get a link to its schedule, or take all meetings.",
    "The link is added to Google Calendar once (Other calendars → From URL) and then updates by itself.",
  ].join("\n").trim(), [
    roleSelect("cal:role", [], { placeholder: "Role", min: 1, max: 1 }),
    bar(btn("All meetings", `cal:pick:${ALL}`), backBtn("menu:home")),
  ]);
}

function linkScreen(env, cal, fresh) {
  const url = calendarLink(env, cal);
  return screen(`🗓 Calendar: ${cal.name}`, [
    fresh ? "A new link is ready. The old one no longer works." : "The permanent link to this schedule:",
    "```",
    url,
    "```",
    "**Google Calendar:** Other calendars **+** → **From URL** → paste the link → **Add calendar**. Changes in the panel appear after Google's refresh (up to several hours).",
    "**Outlook, Apple Calendar:** add a calendar subscription by URL.",
    "Opened in a browser, the link downloads an `.ics` file.",
    "",
    "Anyone with the link sees this schedule. If it leaks, press **New link**.",
  ].join("\n"), [
    bar(
      { type: 2, style: 5, label: "Download .ics", url },
      btn("New link", `cal:reset:${cal.id}`, { style: Style.DANGER }),
      backBtn("cal:open"),
    ),
  ]);
}

async function ensureCalendar(fs, id, name, body, now, reset) {
  const existing = await fs.get(`calendars/${id}`);
  if (existing && !reset) {
    if (existing.name !== name && name) await fs.update(`calendars/${id}`, { name, updatedAt: now });
    return { cal: { ...existing, id, name: name || existing.name }, fresh: false };
  }
  const cal = {
    name: name || existing?.name || id, roleId: id === ALL ? null : id, guildId: body.guild_id ?? existing?.guildId ?? null,
    key: newKey(), createdBy: interactionUser(body).id, createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
  await fs.set(`calendars/${id}`, cal);
  return { cal: { ...cal, id }, fresh: Boolean(existing) };
}

// custom_id: cal:open | cal:role (role select) | cal:pick:all | cal:reset:<id>
export async function handleCalendarInteraction(ctx, body) {
  const fs = createFirestore(ctx);
  if (!(await hasPanelAccess(fs, ctx.env, body))) return ephemeral(NO_ACCESS);
  const now = new Date(ctx.now);
  const [, action = "open", arg = ""] = String(body.data?.custom_id ?? "").split(":");
  if (!publicBase(ctx.env)) return toResponse(body, pickScreen("The bot's public address is unknown: start it with `npm start -- --tunnel` or set MF_PUBLIC_URL."));

  let id, name;
  if (action === "role") {
    id = body.data?.values?.[0];
    name = body.data?.resolved?.roles?.[id]?.name;
    name = name ? `@${name}` : null;
  } else if (action === "pick" && arg === ALL) {
    id = ALL;
    name = "All meetings";
  } else if (action === "reset" && arg) {
    id = arg;
  }
  if (!id) return toResponse(body, pickScreen());

  const reset = action === "reset";
  const { cal, fresh } = await ensureCalendar(fs, id, name, body, now, reset);
  await logEvent(fs, "calendar", reset ? "calendar_link_reset" : "calendar_link_opened", { calendarId: id, by: interactionUser(body).id }, now);
  return toResponse(body, linkScreen(ctx.env, cal, fresh));
}

// does this occurrence belong to the calendar: its role, @everyone (role ID = guild ID), or every meeting
const forCalendar = (cal, id) => (occ) =>
  id === ALL || occ.roleIds.includes(cal.roleId) || (cal.guildId && occ.roleIds.includes(cal.guildId));

async function namesFor(ctx, cal, occurrences) {
  const discord = createDiscord(ctx);
  const roles = new Map(), users = new Map();
  if (cal.guildId) {
    try {
      for (const r of await discord.listRoles(cal.guildId)) roles.set(r.id, r.name === "@everyone" ? "everyone" : `@${r.name}`);
    } catch {}
  }
  for (const userId of new Set(occurrences.flatMap((o) => o.userIds))) {
    try {
      const u = await discord.getUser(userId);
      users.set(userId, u.global_name || u.username);
    } catch {}
  }
  return (occ) => [
    ...occ.roleIds.map((r) => roles.get(r) ?? "a role"),
    ...occ.userIds.map((u) => users.get(u) ?? "a member"),
  ].join(", ");
}

// query: { id, key } → { status, body, contentType, disposition }
export async function serveCalendar(ctx, query) {
  const text = (status, body) => ({ status, body, contentType: "text/plain; charset=utf-8", disposition: "inline" });
  const id = String(query?.id ?? "");
  if (!/^(all|\d{1,25})$/.test(id)) return text(404, "Unknown calendar");
  const fs = createFirestore(ctx);
  const cal = await fs.get(`calendars/${id}`);
  if (!cal || !sameKey(query?.key, cal.key))
    return text(403, "Wrong or old link: ask the mentor for a new one");

  const now = new Date(ctx.now);
  const settings = await loadSettings(fs, ctx.env);
  const tz = settings.meetings.timezone;
  const today = localDate(now, tz).iso;
  const from = new Date(`${addDays(today, -PAST_DAYS)}T00:00:00Z`), to = new Date(`${addDays(today, FUTURE_DAYS)}T00:00:00Z`);
  const meetings = await fs.query("meetings", [["active", "==", true]]);
  const exceptions = await fs.query("meeting_exceptions", [["date", ">=", addDays(today, -PAST_DAYS - 1)]]);
  const occurrences = occurrencesBetween(meetings, exceptions, from, to, settings.meetings).filter(forCalendar(cal, id));
  const people = await namesFor(ctx, cal, occurrences);
  const body = buildIcs(occurrences, { name: `MentorFlow · ${cal.name}`, timezone: tz, now, people });
  const file = `mentorflow-${id === ALL ? "all" : cal.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || id}.ics`;
  return { status: 200, body, contentType: "text/calendar; charset=utf-8", disposition: `attachment; filename="${file}"` };
}
