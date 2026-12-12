import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, meetingRows, mondayOf, reviewWaits } from "../src/aggregate.js";
import { runAnalytics, syncCollection } from "../src/analytics-service.js";
import { handleTaskEvent, checkCards } from "../../pr-review/src/pr-service.js";
import { handleMeetingInteraction, tick } from "../../reminders/src/reminder-service.js";
import { createFirestore, toFirestoreFields } from "../../common/src/firestore.js";
import { createMockApi, ghIssue, ghPr, httpFor, mockEnv } from "../../../test/support/mock-api.mjs";

const ev = (type, at, data = {}) => ({ type, at, ...data });

test("review wait: from publish to the first review; Resend keeps the wait; stale changes-requested is skipped", () => {
  const waits = reviewWaits([
    ev("pr_published", "2026-11-23T10:00:00Z", { cardId: "a", author: "olena" }),
    ev("pr_resent", "2026-11-23T22:00:00Z", { cardId: "a" }),
    ev("pr_state_changed", "2026-11-24T01:00:00Z", { cardId: "a", from: "WAITING", to: "CHANGES_REQUESTED" }),
    // fixed and moved to Ready for Review again: GitHub still says CHANGES_REQUESTED for a while
    ev("pr_published", "2026-11-24T12:00:00Z", { cardId: "a", author: "olena" }),
    ev("pr_state_changed", "2026-11-24T12:10:00Z", { cardId: "a", from: "WAITING", to: "CHANGES_REQUESTED" }),
    ev("pr_state_changed", "2026-11-24T14:00:00Z", { cardId: "a", from: "CHANGES_REQUESTED", to: "APPROVED" }),
    ev("pr_state_changed", "2026-11-24T15:00:00Z", { cardId: "a", from: "APPROVED", to: "MERGED" }),
    // a card published before the data window: no publish event, no wait
    ev("pr_state_changed", "2026-11-24T09:00:00Z", { cardId: "old", from: "WAITING", to: "APPROVED" }),
  ]);
  assert.deepEqual(waits.map((w) => [w.cardId, w.to, w.minutes]), [["a", "CHANGES_REQUESTED", 15 * 60], ["a", "APPROVED", 120]]);
});

test("attendance: expected from roles and people, @everyone, absences; fallback without a member list", () => {
  const occ = [{ id: "d1", meetingId: "daily", date: "2026-11-23", startsAt: "2026-11-23T13:00:00Z", started: true, roleIds: ["dev"], userIds: ["u9"], seenBy: ["u1"] },
               { id: "d2", meetingId: "daily", date: "2026-11-24", startsAt: "2026-11-24T13:00:00Z", started: false, roleIds: ["dev"] },
               { id: "all", meetingId: "town", date: "2026-11-24", startsAt: "2026-11-24T16:00:00Z", started: true, roleIds: ["g1"] }];
  const absences = [{ occurrenceId: "d1", userId: "u2", userName: "Taras" }];
  const members = [{ id: "u1", roles: ["dev", "g1"] }, { id: "u2", roles: ["dev", "g1"] }, { id: "u3", roles: ["qa", "g1"] }];
  const rows = meetingRows(occ, absences, members);
  assert.deepEqual(rows.map((r) => [r.id, r.expected, r.present, r.absent, r.attendancePct]), [["d1", 3, 2, 1, 67], ["all", 3, 3, 0, 100]], "not started meetings are skipped");
  const fallback = meetingRows(occ, absences, null)[0];
  assert.deepEqual([fallback.expected, fallback.present, fallback.absent], [3, 2, 1], "u9 + seenBy u1 + absent u2");
});

test("aggregate: windows, weeks, people, queue; every number is an integer and every row has the same fields", () => {
  const now = "2026-11-26T12:00:00Z"; // Thursday
  const events = [
    ev("pr_published", "2026-11-24T08:00:00Z", { cardId: "c1", author: "olena" }),
    ev("pr_state_changed", "2026-11-24T10:30:00Z", { cardId: "c1", from: "WAITING", to: "APPROVED" }),
    ev("pr_state_changed", "2026-11-25T09:00:00Z", { cardId: "c1", from: "APPROVED", to: "MERGED" }),
    ev("pr_published", "2026-11-25T22:30:00Z", { cardId: "c2", author: "taras" }), // 00:30 on the 26th in Kyiv
    ev("pr_unlinked", "2026-11-25T11:00:00Z", { taskUrl: "x" }),
    ev("pr_published", "2026-11-10T08:00:00Z", { cardId: "c0", author: "olena" }),
  ];
  const occurrences = [{ id: "d1", meetingId: "daily", title: "Daily", date: "2026-11-24", startsAt: "2026-11-24T13:00:00Z", started: true, roleIds: ["dev"], reminderMessages: { 30: "a", 5: "b" } }];
  const absences = [{ occurrenceId: "d1", userId: "u2", date: "2026-11-24" }];
  const members = [{ id: "u1", name: "Olena", roles: ["dev"] }, { id: "u2", name: "Taras", roles: ["dev"] }];
  const cards = [
    { id: "c2", active: true, state: "WAITING", publishedAt: "2026-11-25T22:30:00Z", pr: { title: "Feedback form", url: "u", author: "taras" }, task: { title: "Form" } },
    { id: "c3", active: true, state: "WAITING", publishedAt: "2026-11-25T08:00:00Z", pr: { title: "Old one", url: "u", author: "olena" }, resendCount: 1 },
    { id: "c4", active: true, state: "APPROVED", publishedAt: "2026-11-20T08:00:00Z" },
  ];
  const r = aggregate({ events, occurrences, absences, cards, members, names: { u1: "Olena", u2: "Taras" }, now });

  assert.equal(r.daily.length, 35);
  assert.equal(r.daily.at(-1).date, "2026-11-26");
  const day = (d) => r.daily.find((x) => x.date === d);
  assert.deepEqual([day("2026-11-24").prPublished, day("2026-11-24").reviewsCount, day("2026-11-24").reviewWaitAvgMin, day("2026-11-24").prApproved], [1, 1, 150, 1]);
  assert.equal(day("2026-11-26").prPublished, 1, "days are counted in the team time zone");
  assert.deepEqual([day("2026-11-24").expected, day("2026-11-24").present, day("2026-11-24").attendancePct], [2, 1, 50]);
  assert.equal(day("2026-11-24").day.toISOString(), "2026-11-23T22:00:00.000Z", "midnight in Kyiv");

  assert.equal(r.weekly.length, 12);
  assert.equal(r.weekly.at(-1).week, "2026-11-23");
  assert.deepEqual([r.weekly.at(-1).prPublished, r.weekly.at(-1).prMerged, r.weekly.at(-1).activePeople], [2, 1, 3]);
  assert.equal(r.weekly.find((w) => w.week === "2026-11-09").prPublished, 1);

  const p = Object.fromEntries(r.people.map((x) => [x.id, x]));
  assert.deepEqual([p.github_olena.prsPublished, p.github_olena.prsMerged, p.github_olena.prsApproved, p.github_olena.activityScore], [1, 1, 1, 5]);
  assert.deepEqual([p.discord_u1.person, p.discord_u1.meetingsPresent, p.discord_u2.meetingsAbsent], ["Olena", 1, 1]);

  assert.deepEqual(r.queue.map((q) => [q.id, q.waitingHours, q.overdue]), [["c3", 28, true], ["c2", 13, true]]);
  assert.deepEqual([r.summary.waitingNow, r.summary.waitingOverdue, r.summary.prPublished7d, r.summary.attendancePct7d], [2, 2, 2, 50]);

  // FireQL builds typed columns: a column that mixes integers with doubles or nulls breaks the panel
  for (const [name, rows] of Object.entries({ ...r, summary: [r.summary] })) {
    const keys = JSON.stringify(Object.keys(rows[0]).sort());
    for (const row of rows) {
      assert.equal(JSON.stringify(Object.keys(row).sort()), keys, `${name}: same fields in every row`);
      for (const [k, v] of Object.entries(row)) {
        assert.ok(v !== null && v !== undefined, `${name}.${k} is set`);
        if (typeof v === "number") assert.ok(Number.isInteger(v), `${name}.${k} = ${v} is an integer`);
      }
    }
  }
  assert.equal(mondayOf("2026-11-29"), "2026-11-23");
});

test("sync: writes only changes and deletes documents that are no longer produced", async () => {
  const mock = createMockApi();
  const fs = createFirestore({ http: httpFor(mock), env: mockEnv("http://mock") });
  const day = new Date("2026-11-23T22:00:00Z");
  assert.deepEqual(await syncCollection(fs, "analytics_daily", [{ id: "a", n: 1, day }, { id: "b", n: 2, day }]), { written: 2, deleted: 0 });
  const writes = () => mock.state.log.filter((l) => l.method === "PATCH").length;
  const before = writes();
  assert.deepEqual(await syncCollection(fs, "analytics_daily", [{ id: "a", n: 1, day }, { id: "c", n: 3, day }]), { written: 1, deleted: 1 });
  assert.equal(writes() - before, 1, "unchanged 'a' is not rewritten");
  assert.deepEqual(mock.docs("analytics_daily").map((d) => d.id).sort(), ["a", "c"]);
});

test("end to end: real PR review and reminder events → analytics documents", async () => {
  const mock = createMockApi();
  mock.state.issues.set("mentorflow-lpnu/MentorFlow#17", ghIssue());
  mock.state.prs.set("mentorflow-lpnu/MentorFlow#42", ghPr());
  mock.state.docs.set("settings/main", toFirestoreFields({ channels: { prReview: "555", meetings: "777" } }));
  mock.state.docs.set("meetings/daily", toFirestoreFields({
    active: true, type: "weekly", title: "Daily", zoomUrl: "https://zoom.us/j/1", startDate: "2026-11-01",
    slots: [{ weekday: "mon", time: "15:00", roleIds: ["dev"], userIds: [] }],
  }));
  // the analytics part reads the server member list; the shared mock has no such routes
  const base = httpFor(mock);
  const http = async (opts) => {
    if (opts.method === "GET" && opts.url.endsWith("/discord/channels/777")) return { statusCode: 200, body: { id: "777", guild_id: "g1" }, headers: {} };
    if (opts.method === "GET" && opts.url.includes("/discord/guilds/g1/members"))
      return { statusCode: 200, headers: {}, body: [
        { user: { id: "111", username: "olena" }, nick: "Olena", roles: ["dev"] },
        { user: { id: "222", username: "taras" }, roles: ["dev"] },
        { user: { id: "999", username: "bot", bot: true }, roles: ["dev"] },
      ] };
    return base(opts);
  };
  const env = mockEnv("http://mock");
  const ctx = (now) => ({ http, env, now: new Date(now) });

  // PR review: published on Monday morning, approved 3 h later, merged in the afternoon
  await handleTaskEvent(ctx("2026-11-23T08:00:00Z"), {
    secret: "tasks-secret", sheet: "Sprint 3", row: 12, title: "Login page",
    taskUrl: "https://github.com/mentorflow-lpnu/MentorFlow/issues/17", status: "Ready for Review", previousStatus: "In Progress",
  });
  mock.state.prs.set("mentorflow-lpnu/MentorFlow#42", ghPr({ reviewDecision: "APPROVED" }));
  await checkCards(ctx("2026-11-23T11:00:00Z"));
  mock.state.prs.set("mentorflow-lpnu/MentorFlow#42", ghPr({ reviewDecision: "APPROVED", state: "MERGED", merged: true }));
  await checkCards(ctx("2026-11-23T14:00:00Z"));

  // Reminders: Monday 15:00 Kyiv daily, Olena can't attend
  await tick(ctx("2026-11-23T12:30:00Z"));
  await handleMeetingInteraction(ctx("2026-11-23T12:40:00Z"), {
    type: 5, data: { custom_id: "mt:absentform:daily_2026-11-23_1500", components: [{ type: 1, components: [{ type: 4, custom_id: "status", value: "sick" }] }] },
    member: { nick: "Olena", user: { id: "111", username: "olena" } },
  });
  await tick(ctx("2026-11-23T12:55:00Z"));
  await tick(ctx("2026-11-23T13:00:00Z"));

  const out = await runAnalytics(ctx("2026-11-24T09:00:00Z"));
  assert.equal(out.read.members, 2, "bots are not members");
  const daily = mock.doc("analytics_daily/2026-11-23");
  assert.deepEqual(
    [daily.prPublished, daily.prApproved, daily.prMerged, daily.reviewsCount, daily.reviewWaitAvgMin, daily.meetingsHeld, daily.expected, daily.present, daily.absent, daily.attendancePct],
    [1, 1, 1, 1, 180, 1, 2, 1, 1, 50]);
  const meeting = mock.doc("analytics_meetings/daily_2026-11-23_1500");
  assert.deepEqual([meeting.title, meeting.remindersSent, meeting.attendancePct], ["Daily", 2, 50]);
  assert.equal(mock.doc("analytics_people/github_octocat").prsMerged, 1);
  assert.deepEqual([mock.doc("analytics_people/discord_111").person, mock.doc("analytics_people/discord_222").person], ["Olena", "taras"]);
  assert.equal(mock.docs("analytics_queue").length, 0, "the merged PR left the queue");
  assert.equal(mock.doc("analytics_summary/current").prMerged7d, 1);

  // a second run with no new data writes nothing but the summary
  const again = await runAnalytics(ctx("2026-11-24T09:00:00Z"));
  assert.deepEqual(Object.entries(again.report).filter(([, r]) => r.written).map(([k]) => k), [], "a second run rewrites nothing");
});
