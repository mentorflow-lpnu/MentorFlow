// Meetings: Upcoming, New (Weekly / Every N weeks / One-time), Edit and Cancel — one meeting or the whole series.
// Writes `meetings` and `meeting_exceptions` (docs/schema), which reminders and calendar export read.
import { addDays, unixSeconds, weekdayOf } from "../../common/src/time.js";
import { occurrencesBetween } from "../../reminders/src/schedule.js";
import {
  backBtn, bar, btn, channelSelect, doneScreen, errorList, expiredScreen, mentionList, modal,
  roleSelect, screen, stringSelect, Style, textInput, userSelect,
} from "./ui.js";
import { DAY_NAMES, formatDay, parseDate, parsePositiveInt, parseReminders, parseTime, parseUrl, sortByWeek, WEEK_ORDER } from "./parse.js";
import { problemsText, resolveParticipants, union } from "./participants.js";

export const TYPE_LABEL = { weekly: "Weekly", interval: "Every N weeks", once: "One-time" };
const UPCOMING_DAYS = 7, PICK_DAYS = 60;

// ---------- drafts ----------

export function newMeetingDraft(type, tpl) {
  const roleIds = tpl?.roleIds ?? [], userIds = tpl?.userIds ?? [];
  return {
    kind: "meeting", mode: "new", meetingId: null, type,
    title: tpl?.title ?? "", description: tpl?.description ?? "", zoomUrl: tpl?.zoomUrl ?? "",
    reminders: tpl?.reminders?.length ? tpl.reminders : null, templateId: tpl?.id ?? null,
    channelId: null, startDate: null, endDate: null, everyWeeks: type === "interval" ? 2 : null,
    defaultRoleIds: roleIds, defaultUserIds: userIds,
    slots: type === "weekly" ? [] : [{ weekday: null, date: null, time: null, roleIds, userIds }],
    dayIndex: 0, notes: "",
  };
}

export function draftFromMeeting(m) {
  return {
    kind: "meeting", mode: "edit", meetingId: m.id, type: m.type,
    title: m.title ?? "", description: m.description ?? "", zoomUrl: m.zoomUrl ?? "",
    reminders: m.reminders?.length ? m.reminders : null, templateId: m.templateId ?? null,
    channelId: m.channelId ?? null, startDate: m.startDate ?? null, endDate: m.endDate ?? null,
    everyWeeks: m.everyWeeks ?? null, defaultRoleIds: [], defaultUserIds: [],
    slots: (m.type === "weekly" ? sortByWeek(m.slots ?? []) : (m.slots ?? []).slice(0, 1)).map((s) => ({
      weekday: s.weekday ?? null, date: s.date ?? null, time: s.time ?? null, roleIds: s.roleIds ?? [], userIds: s.userIds ?? [],
    })),
    dayIndex: 0, notes: "",
  };
}

const currentSlot = (d) => d.slots[d.type === "weekly" ? Math.min(d.dayIndex, d.slots.length - 1) : 0];
const hasPeople = (s) => (s.roleIds?.length ?? 0) + (s.userIds?.length ?? 0) > 0;

export function validateMeeting(d) {
  const issues = [];
  if (!parseUrl(d.zoomUrl)) issues.push("The Zoom link is missing or is not a link.");
  if (d.type === "weekly" && !d.slots.length) issues.push("No meeting days are picked.");
  if (d.type === "interval") {
    if (!d.startDate) issues.push("The date of the first meeting is not set.");
    if (!d.everyWeeks) issues.push("\"Every N weeks\" is not set.");
  }
  for (const s of d.slots) {
    const where = d.type === "weekly" ? `${DAY_NAMES[s.weekday]}: ` : "";
    if (d.type === "once" && !s.date) issues.push("The date is not set.");
    if (!s.time) issues.push(`${where}the start time is not set.`);
    if (!hasPeople(s)) issues.push(`${where}no participants.`);
  }
  if (d.endDate && d.startDate && d.endDate < d.startDate) issues.push("The series ends before it starts.");
  return issues;
}

export function meetingDoc(d, today) {
  const people = (s) => ({ roleIds: s.roleIds ?? [], userIds: s.userIds ?? [] });
  let slots;
  if (d.type === "weekly") slots = sortByWeek(d.slots).map((s) => ({ weekday: s.weekday, time: s.time, ...people(s) }));
  else if (d.type === "interval") slots = [{ weekday: weekdayOf(d.startDate), time: d.slots[0].time, ...people(d.slots[0]) }];
  else slots = [{ date: d.slots[0].date, time: d.slots[0].time, ...people(d.slots[0]) }];
  return {
    active: true, type: d.type, slots, zoomUrl: d.zoomUrl,
    title: d.title || null, description: d.description || null,
    reminders: d.reminders?.length ? d.reminders : null,
    channelId: d.channelId || null, templateId: d.templateId || null,
    startDate: d.type === "weekly" ? d.startDate || today : d.type === "interval" ? d.startDate : null,
    endDate: d.type === "once" ? null : d.endDate || null,
    everyWeeks: d.type === "interval" ? d.everyWeeks : null,
  };
}

// ---------- text ----------

function slotLine(d, s) {
  const who = mentionList(s.roleIds, s.userIds) || "no participants";
  if (d.type === "weekly") return `**${DAY_NAMES[s.weekday]}** ${s.time ?? "—:—"} · ${who}`;
  if (d.type === "interval") {
    const when = d.startDate ? `${DAY_NAMES[weekdayOf(d.startDate)]}s from ${formatDay(d.startDate)}` : "first date not set";
    return `Every ${d.everyWeeks ?? "?"} weeks, ${when}, at ${s.time ?? "—:—"} · ${who}`;
  }
  return `${s.date ? formatDay(s.date) : "date not set"} at ${s.time ?? "—:—"} · ${who}`;
}

export function scheduleShort(m) {
  const slots = m.slots ?? [];
  const short = (w) => `${w[0].toUpperCase()}${w.slice(1)}`;
  if (m.type === "weekly") return `Weekly · ${sortByWeek(slots).map((s) => `${short(s.weekday)} ${s.time}`).join(", ")}`;
  if (m.type === "interval") return `Every ${m.everyWeeks} weeks · ${short(slots[0]?.weekday ?? "?")} ${slots[0]?.time ?? ""}`;
  return `One-time · ${slots[0]?.date ? formatDay(slots[0].date) : "?"} ${slots[0]?.time ?? ""}`;
}

const localClock = (iso, tz) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

const meetingName = (m) => m.title || "Meeting";

// ---------- screens ----------

async function activeMeetings(p) {
  const list = await p.fs.query("meetings", [["active", "==", true]]);
  return list.sort((a, b) => meetingName(a).localeCompare(meetingName(b)));
}

async function meetingsHome(p) {
  const d = await p.getDraft();
  const count = (await activeMeetings(p)).length;
  return screen("📅 Meetings", `Active meetings and series: **${count}**.`, [
    bar(
      btn("Upcoming", "menu:mt:up", { style: Style.PRIMARY }),
      btn("New", "menu:mt:new", { style: Style.SUCCESS }),
      btn("Edit", "menu:mt:edit"),
      btn("Cancel", "menu:mt:cancel", { style: Style.DANGER }),
    ),
    bar(backBtn("menu:home"), d?.kind === "meeting" ? btn("Continue the unsaved meeting", "menu:mt:review") : null),
  ]);
}

async function upcomingScreen(p) {
  const tz = p.settings.meetings.timezone;
  const meetings = await activeMeetings(p);
  const exceptions = await p.fs.query("meeting_exceptions", [["date", ">=", addDays(p.today, -1)]]);
  const until = new Date(+p.now + UPCOMING_DAYS * 864e5);
  const occ = occurrencesBetween(meetings, exceptions, p.now, until, p.settings.meetings);
  const moved = new Set(exceptions.filter((x) => x.action === "move").map((x) => `${x.meetingId}|${x.date}`));
  const lines = occ.map((o) =>
    `<t:${unixSeconds(o.startsAt)}:f> · **${o.title || "Meeting"}**${moved.has(`${o.meetingId}|${o.date}`) ? " _(moved)_" : ""} ${mentionList(o.roleIds, o.userIds)}`);
  const names = new Map(meetings.map((m) => [m.id, meetingName(m)]));
  const lastDay = localDateIso(until, tz);
  const cancelled = exceptions
    .filter((x) => x.action === "cancel" && names.has(x.meetingId) && x.date >= p.today && x.date <= lastDay)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => `~~${formatDay(x.date)} · ${names.get(x.meetingId)}~~ cancelled`);
  let text = lines.length ? lines.join("\n") : "No meetings in the next 7 days.";
  if (cancelled.length) text += `\n\n${cancelled.join("\n")}`;
  if (text.length > 3900) text = `${text.slice(0, 3890)}\n…`;
  return screen("📅 Upcoming — next 7 days", text, [bar(backBtn("menu:mt"), btn("New", "menu:mt:new", { style: Style.SUCCESS }))],
    { footer: `Times are shown in your own time zone. Meetings are scheduled in ${tz}.` });
}

const localDateIso = (date, tz) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

async function newScreen(p) {
  const d = await p.getDraft();
  const chosen = d?.kind === "meeting-new" ? d.templateId : null;
  const templates = (await p.fs.query("templates", [])).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const rows = [];
  if (templates.length)
    rows.push(stringSelect("menu:mt:tpl", [
      { label: "No template", value: "-", default: !chosen },
      ...templates.map((t) => ({ label: t.name || t.title || t.id, value: t.id, description: t.title, default: t.id === chosen })),
    ], { placeholder: "Start from a template (optional)" }));
  rows.push(bar(
    btn("Weekly", "menu:mt:type:weekly", { style: Style.PRIMARY }),
    btn("Every N weeks", "menu:mt:type:interval", { style: Style.PRIMARY }),
    btn("One-time", "menu:mt:type:once", { style: Style.PRIMARY }),
  ), bar(backBtn("menu:mt")));
  return screen("📅 New meeting", [
    "**Weekly** — frequent meetings such as dailies: each day has its own time and participants.",
    "**Every N weeks** — rare meetings such as a demo every 2 weeks.",
    "**One-time** — a single meeting on any day.",
    templates.length ? "\nA template fills in the title, description, link, reminders and participants." : "",
  ].join("\n"), rows);
}

function detailsModal(d) {
  const inputs = [
    textInput("title", "Title", { value: d.title, placeholder: "Daily", max: 100 }),
    textInput("description", "Description / agenda", { long: true, value: d.description, max: 1000 }),
    textInput("zoom", "Zoom link", { required: true, value: d.zoomUrl, placeholder: "https://zoom.us/j/…", max: 300 }),
    textInput("reminders", "Reminders, minutes before", { value: (d.reminders ?? []).join(", "), placeholder: "30, 5 (empty: the default)", max: 40 }),
  ];
  if (d.type !== "once")
    inputs.push(textInput("end", "Series end date (optional)", { value: d.endDate, placeholder: "YYYY-MM-DD or DD.MM.YYYY", max: 10 }));
  return modal("menu:mt:details", `${TYPE_LABEL[d.type]} meeting`, inputs);
}

function slotModal(d) {
  const s = currentSlot(d);
  const dateField = { required: true, placeholder: "YYYY-MM-DD or DD.MM.YYYY", max: 10 };
  const inputs = [];
  if (d.type === "once") inputs.push(textInput("date", "Date", { ...dateField, value: s.date }));
  if (d.type === "interval") inputs.push(textInput("date", "Date of the first meeting", { ...dateField, value: d.startDate }));
  inputs.push(textInput("time", "Start time", { required: true, value: s.time, placeholder: "15:00", max: 5 }));
  if (d.type === "interval") inputs.push(textInput("every", "Every N weeks", { required: true, value: d.everyWeeks ?? 2, max: 2 }));
  inputs.push(textInput("people", "Add participants (optional)", { long: true, placeholder: "@developers, Olena, Taras", max: 500 }));
  return modal("menu:mt:whenform", d.type === "weekly" ? DAY_NAMES[s.weekday] : "Date, time and participants", inputs);
}

function daysScreen(d) {
  const days = d.slots.map((s) => s.weekday);
  return screen(`📅 ${d.mode === "edit" ? "Edit" : "New"} weekly meeting · days`,
    d.slots.length ? d.slots.map((s) => slotLine(d, s)).join("\n") : "Pick the meeting days. Each day then gets its own time and participants.",
    [
      stringSelect("menu:mt:days", WEEK_ORDER.map((w) => ({ label: DAY_NAMES[w], value: w, default: days.includes(w) })),
        { placeholder: "Meeting days", min: 1, max: 7 }),
      bar(
        btn("Set up the days ▶", "menu:mt:day:0", { style: Style.PRIMARY, disabled: !d.slots.length }),
        btn("Review", "menu:mt:review", { disabled: !d.slots.length }),
        btn("Edit details", "menu:mt:editdetails"),
      ),
      bar(btn("Discard", "menu:mt:discard", { style: Style.DANGER })),
    ]);
}

function editorScreen(d) {
  const s = currentSlot(d);
  const weekly = d.type === "weekly", i = d.dayIndex, n = d.slots.length;
  const title = weekly ? `📅 ${DAY_NAMES[s.weekday]} · day ${i + 1} of ${n}` : `📅 ${TYPE_LABEL[d.type]} · when and who`;
  const help = weekly
    ? "Pick roles and people below, set the time, or type names with the button."
    : "Pick roles and people below and set the date and time.";
  return screen(title, d.notes ? `⚠️ ${d.notes}` : help, [
    roleSelect("menu:mt:roles", s.roleIds, { placeholder: "Participant roles" }),
    userSelect("menu:mt:users", s.userIds, { placeholder: "Participant people" }),
    bar(
      btn(weekly ? "🕒 Time / type names" : "🕒 Date and time", "menu:mt:when", { style: Style.PRIMARY }),
      weekly && i > 0 ? btn("Same as previous day", "menu:mt:same") : null,
    ),
    bar(
      weekly && i > 0 ? btn("◀ Previous day", `menu:mt:day:${i - 1}`) : null,
      weekly && i < n - 1 ? btn("Next day ▶", `menu:mt:day:${i + 1}`, { style: Style.PRIMARY }) : btn("Review ▶", "menu:mt:review", { style: Style.SUCCESS }),
      weekly ? btn("Days", "menu:mt:sched") : null,
    ),
    bar(btn("Discard", "menu:mt:discard", { style: Style.DANGER })),
  ], { fields: [{ name: "When", value: slotLine(d, s).replace(/ · .*$/, ""), inline: true }, { name: "Participants", value: mentionList(s.roleIds, s.userIds) || "none yet", inline: true }] });
}

function reviewScreen(d, settings) {
  const issues = validateMeeting(d);
  const channel = d.channelId ? `<#${d.channelId}>` : settings.channels.meetings ? `<#${settings.channels.meetings}> (Meetings)` : "not set: choose one or set Meetings in Settings";
  const fields = [
    { name: "Type", value: TYPE_LABEL[d.type], inline: true },
    { name: "Title", value: d.title || "Meeting", inline: true },
    { name: "Reminders", value: `${(d.reminders ?? settings.meetings.reminders).join(", ")} min before`, inline: true },
    { name: "Zoom", value: d.zoomUrl || "—" },
    { name: "Schedule", value: d.slots.map((s) => slotLine(d, s)).join("\n") || "—" },
    { name: "Reminder channel", value: channel, inline: true },
  ];
  if (d.type !== "once") fields.push({ name: "Ends", value: d.endDate ? formatDay(d.endDate) : "no end date", inline: true });
  if (d.description) fields.push({ name: "Description", value: d.description });
  return screen(`📅 ${d.mode === "edit" ? "Edit" : "New"} meeting · review`,
    issues.length ? `**Fix before saving:**\n${errorList(issues)}` : "Check everything and press **Save**.",
    [
      channelSelect("menu:mt:chan", d.channelId, { placeholder: "Reminder channel (default: Meetings)" }),
      bar(
        btn("💾 Save", "menu:mt:save", { style: Style.SUCCESS, disabled: issues.length > 0 }),
        btn("Edit details", "menu:mt:editdetails"),
        btn("Edit schedule", "menu:mt:sched"),
      ),
      bar(btn("Discard", "menu:mt:discard", { style: Style.DANGER })),
    ], { fields });
}

async function pickScreen(p, mode) {
  const meetings = await activeMeetings(p);
  if (!meetings.length)
    return screen(`📅 ${mode === "edit" ? "Edit" : "Cancel"} a meeting`, "There are no active meetings yet.",
      [bar(backBtn("menu:mt"), btn("New", "menu:mt:new", { style: Style.SUCCESS }))]);
  return screen(`📅 ${mode === "edit" ? "Edit" : "Cancel"} a meeting`, "Pick a meeting or series.", [
    stringSelect(`menu:mt:pick:${mode}`, meetings.map((m) => ({ label: meetingName(m), value: m.id, description: scheduleShort(m) })),
      { placeholder: "Meeting" }),
    bar(backBtn("menu:mt")),
  ]);
}

function confirmSeriesCancel(m) {
  return screen("📅 Cancel the whole series?",
    `**${meetingName(m)}** · ${scheduleShort(m)}\n\nReminders stop, and participants get a message in the meetings channel.`,
    [bar(btn("Yes, cancel it", `menu:mt:killall:${m.id}`, { style: Style.DANGER }), backBtn("menu:mt:cancel"))]);
}

// occurrences of one meeting in the next PICK_DAYS days, one per date
async function occurrenceOptions(p, m) {
  const exceptions = (await p.fs.query("meeting_exceptions", [["date", ">=", addDays(p.today, -1)]])).filter((x) => x.meetingId === m.id);
  const occ = occurrencesBetween([m], exceptions, p.now, new Date(+p.now + PICK_DAYS * 864e5), p.settings.meetings);
  const tz = m.timezone || p.settings.meetings.timezone;
  const seen = new Set();
  return occ.filter((o) => !seen.has(o.date) && seen.add(o.date)).slice(0, 25).map((o) => {
    const moved = exceptions.some((x) => x.date === o.date && x.action === "move");
    return { label: `${formatDay(o.date)} ${localClock(o.startsAt, tz)}${moved ? " (moved)" : ""}`, value: o.date, startsAt: o.startsAt };
  });
}

// ---------- notifications ----------

async function notifyParticipants(p, m, text, slots = m.slots ?? []) {
  const channelId = m.channelId || p.settings.channels.meetings;
  if (!channelId) return "No meetings channel is set in Settings, so nobody was notified.";
  const roleIds = union(...slots.map((s) => s.roleIds ?? []));
  const userIds = union(...slots.map((s) => s.userIds ?? []));
  try {
    await p.discord.postMessage(channelId, {
      content: `${mentionList(roleIds, userIds)} ${text}`.trim().slice(0, 2000),
      allowed_mentions: { parse: [], roles: roleIds, users: userIds },
    });
    return `Participants were notified in <#${channelId}>.`;
  } catch (err) {
    return `Saved, but the message to <#${channelId}> failed: ${String(err.message).slice(0, 200)}`;
  }
}

const slotsOnDate = (m, date) =>
  (m.slots ?? []).filter((s) => (m.type === "once" ? s.date === date : s.weekday === weekdayOf(date)));

// ---------- actions ----------

async function loadMeeting(p, id) {
  const m = id ? await p.fs.get(`meetings/${id}`) : null;
  return m && m.active !== false ? m : null;
}

const goneScreen = () => screen("Meeting not found", "It was deleted or cancelled.", [bar(btn("📅 Meetings", "menu:mt"))]);

export async function meetingsSection(p, action, args) {
  switch (action) {
    case "": return meetingsHome(p);
    case "up": return upcomingScreen(p);
    case "new": return newScreen(p);
    case "tpl": {
      const v = p.values[0];
      await p.saveDraft({ kind: "meeting-new", templateId: v && v !== "-" ? v : null });
      return newScreen(p);
    }
    case "type": {
      const type = args[0];
      if (!TYPE_LABEL[type]) return meetingsHome(p);
      const pre = await p.getDraft();
      const tplId = pre?.kind === "meeting-new" ? pre.templateId : null;
      const tpl = tplId ? await p.fs.get(`templates/${tplId}`) : null;
      const d = await p.saveDraft(newMeetingDraft(type, tpl));
      return detailsModal(d);
    }
    case "edit": case "cancel": return pickScreen(p, action);
    case "pick": return pickMeeting(p, args[0], p.values[0]);
    case "series": return seriesAction(p, args[0], args[1]);
    case "one": return oneAction(p, args[0], args[1]);
    case "occ": return occurrenceAction(p, args[0], args[1], p.values[0]);
    case "move": return moveOccurrence(p, args[0], args[1]);
    case "killone": return cancelOccurrence(p, args[0], args[1]);
    case "killall": return cancelSeries(p, args[0]);
    case "discard": {
      await p.clearDraft();
      return meetingsHome(p);
    }
  }

  // wizard steps: they all need the meeting draft
  const d = await p.getDraft();
  if (d?.kind !== "meeting") return expiredScreen("menu:mt");
  switch (action) {
    case "editdetails": return detailsModal(d);
    case "details": return saveDetails(p, d);
    case "sched": return d.type === "weekly" ? daysScreen(d) : editorScreen(d);
    case "days": {
      const picked = WEEK_ORDER.filter((w) => p.values.includes(w));
      d.slots = picked.map((w) => d.slots.find((s) => s.weekday === w)
        ?? { weekday: w, date: null, time: null, roleIds: d.defaultRoleIds ?? [], userIds: d.defaultUserIds ?? [] });
      d.dayIndex = 0;
      d.notes = "";
      return daysScreen(await p.saveDraft(d));
    }
    case "day": {
      d.dayIndex = Math.max(0, Math.min(Number(args[0]) || 0, d.slots.length - 1));
      d.notes = "";
      return editorScreen(await p.saveDraft(d));
    }
    case "roles": case "users": {
      if (!d.slots.length) return daysScreen(d);
      currentSlot(d)[action === "roles" ? "roleIds" : "userIds"] = p.values;
      return editorScreen(await p.saveDraft(d));
    }
    case "same": {
      const prev = d.slots[d.dayIndex - 1], cur = currentSlot(d);
      if (prev) Object.assign(cur, { time: prev.time, roleIds: [...prev.roleIds], userIds: [...prev.userIds] });
      d.notes = "";
      return editorScreen(await p.saveDraft(d));
    }
    case "when": return d.slots.length ? slotModal(d) : daysScreen(d);
    case "whenform": return saveSlot(p, d);
    case "chan": {
      d.channelId = p.values[0] ?? null;
      return reviewScreen(await p.saveDraft(d), p.settings);
    }
    case "review": return reviewScreen(d, p.settings);
    case "save": return saveMeeting(p, d);
  }
  return meetingsHome(p);
}

async function saveDetails(p, d) {
  const f = p.form, errors = [];
  d.title = f.title ?? "";
  d.description = f.description ?? "";
  d.zoomUrl = f.zoom ?? "";
  if (!parseUrl(d.zoomUrl)) errors.push("The Zoom link must start with https://");
  const reminders = parseReminders(f.reminders);
  if (reminders === undefined) errors.push("Reminders must be minutes separated by commas, for example 30, 5.");
  else d.reminders = reminders;
  if (d.type !== "once") {
    const end = f.end ? parseDate(f.end) : null;
    if (f.end && !end) errors.push("The end date must look like 2026-12-31 or 31.12.2026.");
    else d.endDate = end;
  }
  await p.saveDraft(d);
  if (errors.length)
    return screen("📅 Check the details", errorList(errors), [bar(
      btn("Edit details", "menu:mt:editdetails", { style: Style.PRIMARY }),
      btn("Continue anyway", "menu:mt:sched"),
      btn("Discard", "menu:mt:discard", { style: Style.DANGER }),
    )]);
  if (d.mode === "edit") return reviewScreen(d, p.settings);
  return d.type === "weekly" ? daysScreen(d) : editorScreen(d);
}

async function saveSlot(p, d) {
  const f = p.form, s = currentSlot(d), errors = [];
  const time = parseTime(f.time);
  if (time) s.time = time; else errors.push("The time must look like 15:00.");
  if (d.type !== "weekly") {
    const date = parseDate(f.date);
    if (!date) errors.push("The date must look like 2026-12-24 or 24.12.2026.");
    else if (date < p.today && d.mode === "new") errors.push("The date is in the past.");
    else if (d.type === "once") s.date = date;
    else { d.startDate = date; s.weekday = weekdayOf(date); }
  }
  if (d.type === "interval") {
    const every = parsePositiveInt(f.every);
    if (every) d.everyWeeks = every; else errors.push("\"Every N weeks\" must be a number from 1 to 52.");
  }
  if (f.people) {
    let roles = [], members = [];
    try {
      [roles, members] = await Promise.all([p.discord.listRoles(p.guildId), p.discord.listMembers(p.guildId).catch(() => null)]);
      if (!members) { members = []; errors.push("Could not read the member list: turn on Server Members Intent for the bot. Roles still work."); }
    } catch (err) {
      errors.push(`Could not read the server roles: ${String(err.message).slice(0, 150)}`);
    }
    const res = resolveParticipants(f.people, roles, members);
    s.roleIds = union(s.roleIds, res.roleIds);
    s.userIds = union(s.userIds, res.userIds);
    const problems = problemsText(res);
    if (problems) errors.push(problems);
  }
  d.notes = errors.join("\n");
  return editorScreen(await p.saveDraft(d));
}

async function saveMeeting(p, d) {
  const issues = validateMeeting(d);
  if (issues.length) return reviewScreen(d, p.settings);
  const doc = meetingDoc(d, p.today);
  const stamp = p.now.toISOString();
  let id = d.meetingId;
  if (d.mode === "edit") {
    const prev = await p.fs.get(`meetings/${id}`);
    if (!prev) return goneScreen();
    const { id: _ignored, ...rest } = prev;
    await p.fs.set(`meetings/${id}`, { ...rest, ...doc, updatedAt: stamp, updatedBy: p.user.id });
    await p.log("meeting_updated", { meetingId: id, meetingType: d.type });
  } else {
    id = (await p.fs.add("meetings", { ...doc, createdAt: stamp, createdBy: p.user.id })).id;
    await p.log("meeting_created", { meetingId: id, meetingType: d.type });
  }
  await p.clearDraft();
  const reminders = (doc.reminders ?? p.settings.meetings.reminders).join(" and ");
  return doneScreen("✅ Meeting saved", `**${meetingName(doc)}** · ${scheduleShort(doc)}\nReminders will be posted ${reminders} minutes before each meeting.`,
    [btn("Upcoming", "menu:mt:up", { style: Style.PRIMARY }), btn("📅 Meetings", "menu:mt")]);
}

async function pickMeeting(p, mode, id) {
  const m = await loadMeeting(p, id);
  if (!m) return goneScreen();
  if (m.type === "once") return seriesAction(p, mode, id);
  return screen(`📅 ${mode === "edit" ? "Edit" : "Cancel"} · ${meetingName(m)}`, `${scheduleShort(m)}\n\nOne meeting (a holiday, illness, a moved day) or the whole series?`, [bar(
    btn("One meeting", `menu:mt:one:${mode}:${id}`, { style: Style.PRIMARY }),
    btn("Whole series", `menu:mt:series:${mode}:${id}`, { style: mode === "cancel" ? Style.DANGER : Style.SECONDARY }),
    backBtn(`menu:mt:${mode}`),
  )]);
}

async function seriesAction(p, mode, id) {
  const m = await loadMeeting(p, id);
  if (!m) return goneScreen();
  if (mode === "cancel") return confirmSeriesCancel(m);
  return reviewScreen(await p.saveDraft(draftFromMeeting(m)), p.settings);
}

async function oneAction(p, mode, id) {
  const m = await loadMeeting(p, id);
  if (!m) return goneScreen();
  const options = await occurrenceOptions(p, m);
  if (!options.length)
    return screen(`📅 ${meetingName(m)}`, "There are no meetings of this series in the next 60 days.", [bar(backBtn(`menu:mt:${mode}`))]);
  return screen(`📅 ${mode === "edit" ? "Move" : "Cancel"} one meeting · ${meetingName(m)}`, "Pick the date.", [
    stringSelect(`menu:mt:occ:${mode}:${id}`, options, { placeholder: "Date" }),
    bar(backBtn(`menu:mt:${mode}`)),
  ]);
}

async function occurrenceAction(p, mode, id, date) {
  const m = await loadMeeting(p, id);
  if (!m || !date) return goneScreen();
  if (mode === "cancel")
    return screen("📅 Cancel this meeting?", `**${meetingName(m)}** on ${formatDay(date)}.\nParticipants get a message in the meetings channel.`, [bar(
      btn("Yes, cancel it", `menu:mt:killone:${id}:${date}`, { style: Style.DANGER }),
      backBtn(`menu:mt:one:cancel:${id}`),
    )]);
  const ex = await p.fs.get(`meeting_exceptions/${id}_${date}`);
  const time = ex?.newTime || slotsOnDate(m, date)[0]?.time || "";
  return modal(`menu:mt:move:${id}:${date}`, `Move · ${formatDay(date)}`, [
    textInput("date", "New date", { required: true, value: ex?.newDate || date, placeholder: "YYYY-MM-DD or DD.MM.YYYY", max: 10 }),
    textInput("time", "New time", { required: true, value: time, placeholder: "15:00", max: 5 }),
    textInput("zoom", "Zoom link for this meeting", { required: true, value: ex?.zoomUrl || m.zoomUrl, max: 300 }),
  ]);
}

async function moveOccurrence(p, id, date) {
  const m = await loadMeeting(p, id);
  if (!m) return goneScreen();
  const newDate = parseDate(p.form.date), newTime = parseTime(p.form.time), zoomUrl = parseUrl(p.form.zoom);
  const errors = [];
  if (!newDate) errors.push("The date must look like 2026-12-24 or 24.12.2026.");
  if (!newTime) errors.push("The time must look like 15:00.");
  if (!zoomUrl) errors.push("The Zoom link must start with https://");
  if (errors.length)
    return screen("📅 Not moved", errorList(errors), [bar(btn("Try again", `menu:mt:one:edit:${id}`, { style: Style.PRIMARY }), btn("📅 Meetings", "menu:mt"))]);
  await p.fs.set(`meeting_exceptions/${id}_${date}`, {
    meetingId: id, date, action: "move", newDate, newTime,
    ...(zoomUrl !== m.zoomUrl ? { zoomUrl } : {}),
    updatedAt: p.now.toISOString(), updatedBy: p.user.id,
  });
  await p.log("meeting_moved", { meetingId: id, date, newDate, newTime });
  const note = await notifyParticipants(p, m, `**${meetingName(m)}** on ${formatDay(date)} is moved to ${formatDay(newDate)} at ${newTime}.`, slotsOnDate(m, date));
  return doneScreen("✅ Meeting moved", `**${meetingName(m)}**: ${formatDay(date)} → ${formatDay(newDate)} ${newTime}.\n${note}`,
    [btn("Upcoming", "menu:mt:up", { style: Style.PRIMARY }), btn("📅 Meetings", "menu:mt")]);
}

async function cancelOccurrence(p, id, date) {
  const m = await loadMeeting(p, id);
  if (!m) return goneScreen();
  await p.fs.set(`meeting_exceptions/${id}_${date}`, {
    meetingId: id, date, action: "cancel", updatedAt: p.now.toISOString(), updatedBy: p.user.id,
  });
  await p.log("meeting_cancelled", { meetingId: id, date });
  const text = date === p.today
    ? `Today's meeting **${meetingName(m)}** is cancelled.`
    : `**${meetingName(m)}** on ${formatDay(date)} is cancelled.`;
  const note = await notifyParticipants(p, m, text, slotsOnDate(m, date));
  return doneScreen("✅ Meeting cancelled", `${text}\n${note}`, [btn("Upcoming", "menu:mt:up", { style: Style.PRIMARY }), btn("📅 Meetings", "menu:mt")]);
}

async function cancelSeries(p, id) {
  const m = await loadMeeting(p, id);
  if (!m) return goneScreen();
  await p.fs.update(`meetings/${id}`, { active: false, cancelledAt: p.now.toISOString(), cancelledBy: p.user.id });
  await p.log("meeting_series_cancelled", { meetingId: id });
  const text = m.type === "once"
    ? `**${meetingName(m)}** on ${formatDay(m.slots?.[0]?.date ?? p.today)} is cancelled.`
    : `The **${meetingName(m)}** series is cancelled. There will be no more reminders for it.`;
  const note = await notifyParticipants(p, m, text);
  return doneScreen("✅ Cancelled", `${text}\n${note}`, [btn("📅 Meetings", "menu:mt", { style: Style.PRIMARY })]);
}
