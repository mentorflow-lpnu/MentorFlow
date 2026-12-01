// Pure analytics: turns the raw collections (events, meeting_occurrences, absences, pr_cards)
// into small read-friendly documents for Grafana. No I/O here.
//
// Why pre-aggregation: Grafana reads Firestore through the FireQL plugin, which has no
// GROUP BY, COUNT or time macros. So n8n computes the numbers and Grafana only plots them.
// Every numeric field is an integer and is always present: the plugin builds typed columns
// and fails on a column that mixes integers with doubles or nulls.
import { addDays, localDate, zonedToUtc } from "../../common/src/time.js";

export const WINDOW_DAYS = 35;
export const WINDOW_WEEKS = 12;
// a card published before the window can still be reviewed inside it
export const LOOKBACK_BUFFER_DAYS = 14;

const REVIEWED = new Set(["APPROVED", "CHANGES_REQUESTED", "MERGED"]);

export function mondayOf(iso) {
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDays(iso, -((day + 6) % 7));
}

const percent = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);
const average = (xs) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0);
const byTime = (a, b) => String(a.at).localeCompare(String(b.at));

// The first review of each publication: from pr_published to the first review state.
// A Resend keeps the original publish time (the PR waited all along); a re-publish starts a new wait.
// After a re-publish GitHub still reports the old CHANGES_REQUESTED until someone reviews again,
// so that stale decision does not count as a new review.
export function reviewWaits(events) {
  const cards = new Map();
  const waits = [];
  for (const ev of [...events].sort(byTime)) {
    if (!ev.cardId) continue;
    const card = cards.get(ev.cardId) ?? { publishedAt: null, author: null, reviewed: true, lastState: null, stale: null };
    if (ev.type === "pr_published") {
      card.publishedAt = ev.at;
      card.author = ev.author ?? card.author;
      card.reviewed = false;
      card.stale = card.lastState === "CHANGES_REQUESTED" ? "CHANGES_REQUESTED" : null;
      card.lastState = "WAITING";
    } else if (ev.type === "pr_state_changed") {
      const isStale = ev.to === card.stale && ev.from === "WAITING";
      if (!isStale && REVIEWED.has(ev.to) && card.publishedAt && !card.reviewed) {
        waits.push({
          cardId: ev.cardId, author: card.author, at: ev.at, to: ev.to,
          minutes: Math.max(0, Math.round((new Date(ev.at) - new Date(card.publishedAt)) / 60000)),
        });
        card.reviewed = true;
      }
      if (!isStale) card.stale = null;
      card.lastState = ev.to;
    }
    cards.set(ev.cardId, card);
  }
  return waits;
}

export function cardAuthors(events) {
  const authors = new Map();
  for (const ev of [...events].sort(byTime)) if (ev.type === "pr_published" && ev.cardId && ev.author) authors.set(ev.cardId, ev.author);
  return authors;
}

const emptyPrCounts = () => ({
  prPublished: 0, prResent: 0, prUnlinked: 0,
  prApproved: 0, prChangesRequested: 0, prMerged: 0, prClosed: 0,
});

function countPrEvent(target, ev) {
  if (ev.type === "pr_published") target.prPublished++;
  else if (ev.type === "pr_resent") target.prResent++;
  else if (ev.type === "pr_unlinked") target.prUnlinked++;
  else if (ev.type === "pr_state_changed") {
    if (ev.to === "APPROVED") target.prApproved++;
    else if (ev.to === "CHANGES_REQUESTED") target.prChangesRequested++;
    else if (ev.to === "MERGED") target.prMerged++;
    else if (ev.to === "CLOSED") target.prClosed++;
  }
}

// One held meeting. The bot only knows declared absences, so:
// expected = the meeting's people + members of its roles (from the Discord member list),
// absent = "I can't attend today" statuses, present = expected minus absent.
// Without a member list (no Server Members Intent) expected falls back to the people the bot saw.
export function meetingRows(occurrences, absences, members = null) {
  const absentBy = new Map();
  for (const a of absences) absentBy.set(a.occurrenceId, [...(absentBy.get(a.occurrenceId) ?? []), a]);
  return occurrences
    .filter((o) => o.started)
    .map((o) => {
      const absent = absentBy.get(o.id) ?? [];
      const absentIds = [...new Set(absent.map((a) => a.userId))];
      const roleIds = new Set(o.roleIds ?? []);
      const fromRoles = members ? members.filter((m) => m.roles.some((r) => roleIds.has(r))).map((m) => m.id) : [...(o.seenBy ?? [])];
      const expectedIds = [...new Set([...(o.userIds ?? []), ...fromRoles, ...absentIds])];
      const presentIds = expectedIds.filter((id) => !absentIds.includes(id));
      return {
        id: o.id,
        meetingId: o.meetingId ?? "",
        title: o.title || o.meetingId || "Meeting",
        date: o.date,
        startsAt: new Date(o.startsAt ?? `${o.date}T00:00:00Z`),
        expected: expectedIds.length,
        present: presentIds.length,
        absent: absentIds.length,
        attendancePct: percent(presentIds.length, expectedIds.length),
        remindersSent: Object.keys(o.reminderMessages ?? {}).length,
        presentIds,
        absentIds,
      };
    })
    .sort((a, b) => a.startsAt - b.startsAt);
}

// Discord user ID → name: the member list, overridden by the nickname saved with an absence status.
export function knownNames(absences, members = []) {
  const names = {};
  for (const m of members ?? []) if (m.id && m.name) names[m.id] = m.name;
  for (const a of [...absences].sort((x, y) => String(x.updatedAt).localeCompare(String(y.updatedAt))))
    if (a.userId && a.userName) names[a.userId] = a.userName;
  return names;
}

function periodStats(evs, waits, meetings) {
  const pr = emptyPrCounts();
  for (const ev of evs) countPrEvent(pr, ev);
  const present = meetings.reduce((s, m) => s + m.present, 0);
  const absent = meetings.reduce((s, m) => s + m.absent, 0);
  const expected = meetings.reduce((s, m) => s + m.expected, 0);
  return {
    ...pr,
    reviewsCount: waits.length,
    reviewWaitAvgMin: average(waits.map((w) => w.minutes)),
    reviewWaitMaxMin: waits.length ? Math.max(...waits.map((w) => w.minutes)) : 0,
    meetingsHeld: meetings.length,
    expected, present, absent,
    attendancePct: percent(present, expected),
  };
}

export function aggregate({ events = [], occurrences = [], absences = [], cards = [], members = null, names = {}, now, timezone = "Europe/Kyiv", resendAfterHours = 12 }) {
  const tz = timezone;
  const nowDate = new Date(now);
  const today = localDate(nowDate, tz).iso;
  const dayOf = (at) => localDate(new Date(at), tz).iso;
  const startOfDay = (iso) => zonedToUtc(iso, "00:00", tz);

  const waits = reviewWaits(events);
  const authors = cardAuthors(events);
  const meetings = meetingRows(occurrences, absences, members);
  const prEvents = events.filter((e) => String(e.type ?? "").startsWith("pr_"));

  const inRange = (from, to) => ({
    evs: prEvents.filter((e) => { const d = dayOf(e.at); return d >= from && d <= to; }),
    waits: waits.filter((w) => { const d = dayOf(w.at); return d >= from && d <= to; }),
    meetings: meetings.filter((m) => m.date >= from && m.date <= to),
  });

  // ---- daily, the last WINDOW_DAYS days including today
  const daily = [];
  for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const r = inRange(date, date);
    daily.push({ id: date, date, day: startOfDay(date), ...periodStats(r.evs, r.waits, r.meetings) });
  }

  // ---- weekly team totals, the last WINDOW_WEEKS weeks including the current one
  const thisMonday = mondayOf(today);
  const weekly = [];
  for (let i = WINDOW_WEEKS - 1; i >= 0; i--) {
    const week = addDays(thisMonday, -7 * i);
    const r = inRange(week, addDays(week, 6));
    const people = new Set([
      ...r.evs.filter((e) => e.type === "pr_published" && e.author).map((e) => `gh:${e.author}`),
      ...r.meetings.flatMap((m) => m.presentIds.map((id) => `dc:${id}`)),
    ]);
    weekly.push({ id: week, week, weekStart: startOfDay(week), ...periodStats(r.evs, r.waits, r.meetings), activePeople: people.size });
  }

  // ---- people, the current week: GitHub authors (PR work) and Discord members (meetings).
  // The project keeps no member database, so the two identities are not merged.
  const current = inRange(thisMonday, addDays(thisMonday, 6));
  const people = new Map();
  const person = (kind, key, name) => {
    const id = `${kind}_${key}`;
    if (!people.has(id))
      people.set(id, {
        id, week: thisMonday, kind, key: String(key), person: name || String(key),
        prsPublished: 0, prsMerged: 0, prsApproved: 0, changesRequested: 0,
        meetingsPresent: 0, meetingsAbsent: 0, activityScore: 0,
      });
    return people.get(id);
  };
  for (const ev of current.evs) {
    if (ev.type === "pr_published" && ev.author) person("github", ev.author, ev.author).prsPublished++;
    if (ev.type === "pr_state_changed" && authors.has(ev.cardId)) {
      const p = person("github", authors.get(ev.cardId), authors.get(ev.cardId));
      if (ev.to === "MERGED") p.prsMerged++;
      if (ev.to === "APPROVED") p.prsApproved++;
      if (ev.to === "CHANGES_REQUESTED") p.changesRequested++;
    }
  }
  for (const m of current.meetings) {
    for (const id of m.presentIds) person("discord", id, names[id]).meetingsPresent++;
    for (const id of m.absentIds) person("discord", id, names[id]).meetingsAbsent++;
  }
  for (const p of people.values()) p.activityScore = 3 * p.prsPublished + 2 * p.prsMerged + p.meetingsPresent;

  // ---- review queue: active cards still waiting for a review
  const queue = cards
    .filter((c) => c.active && c.state === "WAITING")
    .map((c) => {
      const published = new Date(c.publishedAt);
      const hours = Math.max(0, Math.floor((nowDate - published) / 36e5));
      return {
        id: c.id,
        title: c.pr?.title || c.task?.title || c.id,
        url: c.pr?.url || "",
        author: c.pr?.author || "",
        task: c.task?.title || "",
        publishedAt: published,
        waitingHours: hours,
        resendCount: Number(c.resendCount ?? 0),
        overdue: hours >= resendAfterHours,
      };
    })
    .sort((a, b) => b.waitingHours - a.waitingHours);

  // ---- summary for the KPI row: the last 7 days and the queue right now
  const last7 = inRange(addDays(today, -6), today);
  const s7 = periodStats(last7.evs, last7.waits, last7.meetings);
  const summary = {
    id: "current",
    updatedAt: nowDate,
    waitingNow: queue.length,
    waitingOverdue: queue.filter((q) => q.overdue).length,
    prPublished7d: s7.prPublished,
    prMerged7d: s7.prMerged,
    reviewsCount7d: s7.reviewsCount,
    reviewWaitAvgMin7d: s7.reviewWaitAvgMin,
    meetingsHeld7d: s7.meetingsHeld,
    attendancePct7d: s7.attendancePct,
    activePeople7d: new Set([
      ...last7.evs.filter((e) => e.type === "pr_published" && e.author).map((e) => `gh:${e.author}`),
      ...last7.meetings.flatMap((m) => m.presentIds.map((id) => `dc:${id}`)),
    ]).size,
  };

  const meetingDocs = meetings
    .filter((m) => m.date >= addDays(today, -(WINDOW_DAYS - 1)))
    .map(({ presentIds, absentIds, ...m }) => m);

  return { daily, weekly, meetings: meetingDocs, people: [...people.values()], queue, summary };
}
