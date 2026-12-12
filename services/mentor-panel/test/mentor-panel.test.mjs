import { test } from "node:test";
import assert from "node:assert/strict";
import { handleMenuInteraction } from "../src/panel-service.js";
import { parseDate, parseReminders, parseTime, parseUrl, formatDay } from "../src/parse.js";
import { resolveParticipants } from "../src/participants.js";
import { meetingDoc, newMeetingDraft, validateMeeting } from "../src/meetings-panel.js";
import { announcementMessage } from "../src/announce-panel.js";
import { occurrencesBetween } from "../../reminders/src/schedule.js";
import { toFirestoreFields } from "../../common/src/firestore.js";
import { createMockApi, httpFor, mockEnv } from "../../../test/support/mock-api.mjs";

const MENTOR_ROLE = "800", DEV = "900", MEETINGS = "777", GENERAL = "778";
const NOW = "2026-12-07T08:00:00Z"; // Monday, 10:00 in Kyiv

function setup() {
  const mock = createMockApi();
  mock.state.docs.set("settings/main", toFirestoreFields({ channels: { meetings: MEETINGS, general: GENERAL } }));
  mock.state.roles = [{ id: DEV, name: "developers" }, { id: MENTOR_ROLE, name: "mentor" }, { id: "g1", name: "@everyone" }];
  mock.state.members = [
    { user: { id: "111", username: "olena" } },
    { user: { id: "112", username: "taras_k", global_name: "Taras" } },
    { user: { id: "113", username: "taras_m", global_name: "Taras" } },
  ];
  const env = { ...mockEnv("http://mock"), MENTOR_ROLE_ID: MENTOR_ROLE };
  const run = (body, now = NOW) => handleMenuInteraction({ http: httpFor(mock), env, now: new Date(now) }, body);
  return { mock, run };
}

const member = (id, roles = [MENTOR_ROLE], permissions = "0") =>
  ({ member: { user: { id, username: `u${id}` }, roles, permissions }, guild_id: "g1" });
const MENTOR = member("1");
const IN_MENU = { message: { id: "menu", flags: 64 } };
const command = (who = MENTOR) => ({ type: 2, data: { name: "mentor" }, ...who });
const click = (customId, who = MENTOR, data = {}) => ({ type: 3, data: { custom_id: customId, component_type: 2, ...data }, ...IN_MENU, ...who });
const pick = (customId, values, who = MENTOR, resolved) => click(customId, who, { component_type: 3, values, ...(resolved ? { resolved } : {}) });
const submit = (customId, fields, who = MENTOR) => ({
  type: 5, ...IN_MENU, ...who,
  data: { custom_id: customId, components: Object.entries(fields).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) },
});

const ids = (res) => (res.data.components ?? []).flatMap((r) => r.components).map((c) => c.custom_id).filter(Boolean);
const text = (res) => [res.data.content, ...(res.data.embeds ?? []).flatMap((e) => [e.title, e.description, ...(e.fields ?? []).map((f) => `${f.name}: ${f.value}`)])].join("\n");
const modalField = (res, id) => res.data.components.map((r) => r.components[0]).find((c) => c.custom_id === id);

test("parsing: time, dates, reminders, day names", () => {
  assert.equal(parseTime("9:30"), "09:30");
  assert.equal(parseTime("15.00"), "15:00");
  assert.equal(parseTime("24:00"), null);
  assert.equal(parseDate("24.12.2026"), "2026-12-24");
  assert.equal(parseDate("2026-2-3"), "2026-02-03");
  assert.equal(parseDate("31.02.2026"), null);
  assert.deepEqual(parseReminders("5, 30, 30"), [30, 5]);
  assert.equal(parseReminders(""), null);
  assert.equal(parseReminders("soon"), undefined);
  assert.equal(formatDay("2026-12-09"), "Wed 9 Dec");
  assert.equal(parseUrl(" https://us02web.zoom.us/j/123?pwd=a "), "https://us02web.zoom.us/j/123?pwd=a");
  assert.equal(parseUrl("zoom.us/j/1"), null);
  assert.equal(parseUrl("https://"), null);
});

test("participants typed as text: roles, people, mentions, not found, ambiguous", () => {
  const { roles, members } = { roles: [{ id: DEV, name: "developers" }], members: setup().mock.state.members };
  const r = resolveParticipants("@developers, Olena, <@999>, Taras, Ghost", roles, members);
  assert.deepEqual(r.roleIds, [DEV]);
  assert.deepEqual(r.userIds, ["111", "999"]);
  assert.deepEqual(r.notFound, ["Ghost"]);
  assert.deepEqual(r.ambiguous, ["Taras"]);
  assert.deepEqual(resolveParticipants("<@&900> <@111>", [], []).userIds, ["111"]);
});

test("access: mentor role, owner, administrators and the access list; others are refused", async () => {
  const { run } = setup();
  assert.match((await run(command(member("2", [])))).data.content, /No access/);
  assert.equal((await run(command({ user: { id: "1" } }))).data.content.match(/No access/) !== null, true, "direct messages are refused");
  const ok = await run(command());
  assert.equal(ok.type, 4);
  assert.equal(ok.data.flags, 64, "only the mentor sees the menu");
  assert.deepEqual(ids(ok), ["menu:mt", "menu:tpl", "menu:ann", "cal:open", "menu:set", "menu:acc"]);
  assert.equal((await run(command(member("3", [], "8")))).type, 4, "administrator");

  // the pinned panel is a normal message: the menu opens as a new ephemeral message
  const fromPinned = await run({ type: 3, data: { custom_id: "menu:open" }, message: { id: "pinned", flags: 0 }, ...MENTOR });
  assert.equal(fromPinned.type, 4);
  assert.equal(fromPinned.data.flags, 64);
  // inside the menu every screen replaces the same message
  assert.equal((await run(click("menu:mt"))).type, 7);
});

test("access list: an added member opens the menu, a removed one can't", async () => {
  const { mock, run } = setup();
  const guest = member("555", []);
  assert.match((await run(command(guest))).data.content, /No access/);
  const added = await run(pick("menu:acc:add", ["555"], MENTOR, { users: { 555: { id: "555", username: "guest" } } }));
  assert.match(text(added), /Added: <@555>/);
  assert.equal(mock.doc("access/555").name, "guest");
  assert.equal((await run(command(guest))).type, 4);
  await run(pick("menu:acc:del", ["555"]));
  assert.equal(mock.doc("access/555"), null);
  assert.match((await run(command(guest))).data.content, /No access/);
});

test("weekly meeting: days with their own time and participants → meetings document that reminders read", async () => {
  const { mock, run } = setup();
  assert.deepEqual(ids(await run(click("menu:mt:new"))), ["menu:mt:type:weekly", "menu:mt:type:interval", "menu:mt:type:once", "menu:mt"]);
  const details = await run(click("menu:mt:type:weekly"));
  assert.equal(details.type, 9, "details modal");
  assert.equal(details.data.custom_id, "menu:mt:details");

  const days = await run(submit("menu:mt:details", { title: "Daily", description: "Status", zoom: "https://zoom.us/j/1", reminders: "", end: "" }));
  assert.ok(ids(days).includes("menu:mt:days"));
  await run(pick("menu:mt:days", ["wed", "mon"]));

  let day = await run(click("menu:mt:day:0"));
  assert.match(day.data.embeds[0].title, /Monday · day 1 of 2/);
  await run(pick("menu:mt:roles", [DEV]));
  day = await run(submit("menu:mt:whenform", { time: "15:00", people: "Olena, Ghost" }));
  assert.match(day.data.embeds[0].description, /Not found: Ghost/);
  assert.match(text(day), /<@&900> <@111>/);

  day = await run(click("menu:mt:day:1"));
  assert.match(day.data.embeds[0].title, /Wednesday/);
  assert.ok(ids(day).includes("menu:mt:same"));
  day = await run(click("menu:mt:same"));
  assert.match(text(day), /Wednesday\*\* 15:00/);

  const review = await run(click("menu:mt:review"));
  assert.match(review.data.embeds[0].description, /press \*\*Save\*\*/);
  const done = await run(click("menu:mt:save"));
  assert.match(done.data.embeds[0].title, /Meeting saved/);
  assert.equal(mock.doc("panel_drafts/1"), null, "the draft is removed");

  const [saved] = mock.docs("meetings");
  assert.equal(saved.type, "weekly");
  assert.equal(saved.startDate, "2026-12-07");
  assert.deepEqual(saved.slots, [
    { weekday: "mon", time: "15:00", roleIds: [DEV], userIds: ["111"] },
    { weekday: "wed", time: "15:00", roleIds: [DEV], userIds: ["111"] },
  ]);
  assert.ok(mock.docs("events").some((e) => e.type === "meeting_created" && e.source === "mentor-panel"));

  // the reminder scheduler sees exactly these meetings
  const occ = occurrencesBetween([saved], [], new Date(NOW), new Date("2026-12-10T00:00:00Z"), { timezone: "Europe/Kyiv", reminders: [30, 5] });
  assert.deepEqual(occ.map((o) => o.startsAt), ["2026-12-07T13:00:00.000Z", "2026-12-09T13:00:00.000Z"]);

  const upcoming = await run(click("menu:mt:up"));
  assert.match(upcoming.data.embeds[0].description, /<t:\d+:f> · \*\*Daily\*\*/);
});

test("wizard validation: nothing is saved until every day has a time and participants", async () => {
  const d = newMeetingDraft("weekly");
  d.zoomUrl = "https://zoom.us/j/1";
  d.slots = [{ weekday: "mon", time: null, roleIds: [], userIds: [] }];
  assert.deepEqual(validateMeeting(d), ["Monday: the start time is not set.", "Monday: no participants."]);
  const once = { ...newMeetingDraft("once"), zoomUrl: "https://z" };
  once.slots[0] = { date: "2026-12-24", time: "18:00", roleIds: [DEV], userIds: [] };
  assert.deepEqual(validateMeeting(once), []);
  assert.deepEqual(meetingDoc(once, "2026-12-07").slots, [{ date: "2026-12-24", time: "18:00", roleIds: [DEV], userIds: [] }]);

  const { mock, run } = setup();
  await run(click("menu:mt:type:once"));
  await run(submit("menu:mt:details", { title: "Retro", zoom: "not a link", reminders: "soon" }));
  const review = await run(click("menu:mt:review"));
  assert.match(review.data.embeds[0].description, /Zoom link/);
  assert.equal(review.data.components[1].components[0].disabled, true, "Save is disabled");
  await run(click("menu:mt:save"));
  assert.equal(mock.docs("meetings").length, 0);
});

test("every N weeks and one-time: the weekday comes from the first date", async () => {
  const { mock, run } = setup();
  await run(click("menu:mt:type:interval"));
  await run(submit("menu:mt:details", { title: "Demo", zoom: "https://zoom.us/j/2", reminders: "60, 10" }));
  await run(pick("menu:mt:roles", [DEV]));
  const slot = await run(submit("menu:mt:whenform", { date: "10.12.2026", time: "12:00", every: "2" }));
  assert.match(text(slot), /Every 2 weeks, Thursdays from Thu 10 Dec, at 12:00/);
  await run(click("menu:mt:save"));
  const [demo] = mock.docs("meetings");
  assert.deepEqual([demo.type, demo.everyWeeks, demo.startDate, demo.reminders, demo.slots[0].weekday], ["interval", 2, "2026-12-10", [60, 10], "thu"]);
});

test("one meeting: move and cancel → meeting_exceptions, a message to participants, Upcoming shows it", async () => {
  const { mock, run } = setup();
  mock.state.docs.set("meetings/daily", toFirestoreFields({
    active: true, type: "weekly", title: "Daily", zoomUrl: "https://zoom.us/j/1", startDate: "2026-12-01",
    slots: [{ weekday: "mon", time: "15:00", roleIds: [DEV], userIds: [] }, { weekday: "wed", time: "15:00", roleIds: [DEV], userIds: ["111"] }],
  }));

  const scope = await run(pick("menu:mt:pick:cancel", ["daily"]));
  assert.deepEqual(ids(scope), ["menu:mt:one:cancel:daily", "menu:mt:series:cancel:daily", "menu:mt:cancel"]);
  const dates = await run(click("menu:mt:one:cancel:daily"));
  const options = dates.data.components[0].components[0].options;
  assert.deepEqual(options.slice(0, 3).map((o) => o.label), ["Mon 7 Dec 15:00", "Wed 9 Dec 15:00", "Mon 14 Dec 15:00"]);
  await run(pick("menu:mt:occ:cancel:daily", ["2026-12-09"]));
  const cancelled = await run(click("menu:mt:killone:daily:2026-12-09"));
  assert.match(text(cancelled), /Participants were notified/);
  assert.deepEqual(mock.doc("meeting_exceptions/daily_2026-12-09"), {
    meetingId: "daily", date: "2026-12-09", action: "cancel", updatedAt: new Date(NOW).toISOString(), updatedBy: "1",
  });
  const [msg] = mock.channelMessages(MEETINGS);
  assert.equal(msg.content, "<@&900> <@111> **Daily** on Wed 9 Dec is cancelled.");
  assert.deepEqual(msg.allowed_mentions, { parse: [], roles: [DEV], users: ["111"] });

  // today's meeting gets the "Today's meeting" wording
  await run(click("menu:mt:killone:daily:2026-12-07"));
  assert.match(mock.channelMessages(MEETINGS)[1].content, /Today's meeting \*\*Daily\*\* is cancelled/);

  const move = await run(pick("menu:mt:occ:edit:daily", ["2026-12-14"]));
  assert.equal(move.type, 9);
  assert.equal(modalField(move, "time").value, "15:00");
  await run(submit("menu:mt:move:daily:2026-12-14", { date: "11.12.2026", time: "17:30", zoom: "https://zoom.us/j/1" }));
  const moved = mock.doc("meeting_exceptions/daily_2026-12-14");
  assert.deepEqual([moved.action, moved.newDate, moved.newTime, moved.zoomUrl], ["move", "2026-12-11", "17:30", undefined]);

  const upcoming = (await run(click("menu:mt:up"))).data.embeds[0].description;
  assert.match(upcoming, /~~Wed 9 Dec · Daily~~ cancelled/);
  assert.match(upcoming, /\*\*Daily\*\* _\(moved\)_/);
  assert.doesNotMatch(upcoming, /<t:1765112400:f>/, "Mon 7 Dec 15:00 is cancelled");
});

test("whole series: edit keeps the document, cancel deactivates it", async () => {
  const { mock, run } = setup();
  mock.state.docs.set("meetings/demo", toFirestoreFields({
    active: true, type: "interval", title: "Demo", zoomUrl: "https://zoom.us/j/2", startDate: "2026-12-10", everyWeeks: 2,
    createdAt: "2026-12-01T00:00:00.000Z", slots: [{ weekday: "thu", time: "12:00", roleIds: [DEV], userIds: [] }],
  }));
  const review = await run(click("menu:mt:series:edit:demo"));
  assert.match(review.data.embeds[0].title, /Edit meeting · review/);
  const modal = await run(click("menu:mt:editdetails"));
  assert.equal(modalField(modal, "title").value, "Demo");
  await run(submit("menu:mt:details", { title: "Sprint demo", zoom: "https://zoom.us/j/2", reminders: "30, 5", end: "31.01.2027" }));
  await run(click("menu:mt:save"));
  const doc = mock.doc("meetings/demo");
  assert.deepEqual([doc.title, doc.endDate, doc.createdAt, doc.updatedBy, doc.everyWeeks], ["Sprint demo", "2027-01-31", "2026-12-01T00:00:00.000Z", "1", 2]);
  assert.equal(mock.docs("meetings").length, 1);

  await run(click("menu:mt:killall:demo"));
  assert.equal(mock.doc("meetings/demo").active, false);
  assert.match(mock.channelMessages(MEETINGS)[0].content, /The \*\*Sprint demo\*\* series is cancelled/);
  assert.match(text(await run(pick("menu:mt:pick:edit", ["demo"]))), /not found/);
});

test("templates: starter set, default participants, a meeting created from a template gets its fields", async () => {
  const { mock, run } = setup();
  await run(click("menu:tpl:seed"));
  assert.deepEqual(mock.docs("templates").map((t) => t.name).sort(), ["Daily", "Demo", "Planning", "Retro"]);
  await run(pick(`menu:tpl:roles:daily`, [DEV]));
  const saved = await run(submit("menu:tpl:form:daily", { name: "Daily", title: "General Meeting", description: "Agenda", zoom: "https://zoom.us/j/9", reminders: "15" }));
  assert.match(text(saved), /General Meeting/);
  assert.deepEqual(mock.doc("templates/daily").roleIds, [DEV], "editing keeps participants");

  await run(pick("menu:mt:tpl", ["daily"]));
  const modal = await run(click("menu:mt:type:weekly"));
  assert.deepEqual(["title", "zoom", "reminders"].map((k) => modalField(modal, k).value), ["General Meeting", "https://zoom.us/j/9", "15"]);
  await run(submit("menu:mt:details", { title: "General Meeting", zoom: "https://zoom.us/j/9", reminders: "15" }));
  await run(pick("menu:mt:days", ["tue"]));
  await run(submit("menu:mt:whenform", { time: "10:00" }));
  await run(click("menu:mt:save"));
  const [m] = mock.docs("meetings");
  assert.deepEqual([m.templateId, m.reminders, m.slots[0].roleIds], ["daily", [15], [DEV]]);

  await run(click("menu:tpl:delok:daily"));
  assert.equal(mock.doc("templates/daily"), null);
});

test("settings: channels, meetings, PR labels and feedback are written to settings/main", async () => {
  const { mock, run } = setup();
  await run(pick("menu:set:chsel:prReview", ["555"]));
  assert.deepEqual(mock.doc("settings/main").channels, { meetings: MEETINGS, general: GENERAL, prReview: "555" });

  const bad = await run(submit("menu:set:mtsave", { reminders: "15, 5", timezone: "Mars/Base" }));
  assert.match(bad.data.embeds[0].description, /Unknown time zone/);
  assert.deepEqual(mock.doc("settings/main").meetings, { reminders: [15, 5] });

  await run(submit("menu:set:lblform", { label: "Design" }));
  const saved = await run(pick("menu:set:lblrole:design", ["901"]));
  assert.match(saved.data.embeds[0].description, /`design` → <@&901>/, "the screen after saving shows the new label");
  await run(pick("menu:set:prdef", ["902"]));
  await run(submit("menu:set:prform", { sheet: "", hours: "24", approved: "👍", merged: "🎉", changes: "✏️" }));
  assert.deepEqual(mock.doc("settings/main").pr, {
    labelRoles: { design: "901" }, defaultRoleIds: ["902"], tasksSheetUrl: null, resendAfterHours: 24,
    emojis: { approved: "👍", merged: "🎉", changesRequested: "✏️" },
  });
  const removed = await run(pick("menu:set:lbldel", ["design"]));
  assert.deepEqual(mock.doc("settings/main").pr.labelRoles, {});
  assert.doesNotMatch(removed.data.embeds[0].description, /design/);

  await run(submit("menu:set:fbsave", { form: "https://forms.gle/x", dashboard: "", average: "2,5", sprint: "19.12.2026" }));
  assert.deepEqual(mock.doc("settings/main").feedback, { formUrl: "https://forms.gle/x", dashboardUrl: null, negativeAverage: 2.5, sprintEndDate: "2026-12-19" });
  assert.ok(mock.docs("events").filter((e) => e.type === "settings_changed").length >= 5);
});

test("feedback form from the panel: needs a link, asks first, then posts to General and the schedule skips that sprint", async () => {
  const { mock, run } = setup();
  assert.match((await run(click("menu:set:fbask"))).data.embeds[0].description, /Set the Google Form link first/);
  await run(submit("menu:set:fbsave", { form: "https://forms.gle/x?entry.1={sprint}", dashboard: "", average: "2", sprint: "19.12.2026" }));
  const ask = await run(click("menu:set:fbask"));
  assert.match(ask.data.embeds[0].description, /<#778> now, for the sprint ending \*\*2026-12-19\*\*/);
  assert.match(ask.data.embeds[0].description, /entry\.1=2026-12-19$/);
  assert.equal(mock.channelMessages(GENERAL).length, 0, "nothing is posted before Send");
  assert.deepEqual(ids(ask), ["menu:set:fbsend", "menu:set"]);

  const sent = await run(click("menu:set:fbsend"));
  assert.equal(sent.data.embeds[0].title, "📝 Feedback form sent");
  const [msg] = mock.channelMessages(GENERAL);
  assert.equal(msg.components[0].components[0].url, "https://forms.gle/x?entry.1=2026-12-19");
  assert.equal(mock.doc("feedback_mailings/2026-12-19").by, "panel");
});

test("announcement: mentions exactly the chosen people, @everyone needs a confirmation", async () => {
  assert.deepEqual(announcementMessage({ roleIds: [DEV], userIds: ["111"], everyone: "", text: "Hi" }), {
    content: "<@&900> <@111>\nHi", allowed_mentions: { parse: [], roles: [DEV], users: ["111"] },
  });
  const { mock, run } = setup();
  const start = await run(click("menu:ann"));
  assert.match(start.data.embeds[0].description, /<#778>/, "General by default");
  await run(click("menu:ann:all:everyone"));
  await run(submit("menu:ann:textform", { text: "Demo tomorrow at 12:00" }));
  const preview = await run(click("menu:ann:preview"));
  assert.match(preview.data.embeds[0].description, /@everyone\nDemo tomorrow/);
  const confirm = await run(click("menu:ann:send"));
  assert.match(confirm.data.embeds[0].title, /Notify @everyone/);
  assert.equal(mock.channelMessages(GENERAL).length, 0, "nothing is sent before the confirmation");
  await run(click("menu:ann:sendok"));
  const [msg] = mock.channelMessages(GENERAL);
  assert.equal(msg.content, "@everyone\nDemo tomorrow at 12:00");
  assert.deepEqual(msg.allowed_mentions.parse, ["everyone"]);
  const [doc] = mock.docs("announcements");
  assert.deepEqual([doc.channelId, doc.messageId, doc.everyone, doc.sentBy], [GENERAL, msg.id, "everyone", "1"]);
  assert.equal(mock.doc("panel_drafts/1"), null);
});

test("an old wizard step after the draft is gone shows a restart screen instead of failing", async () => {
  const { run } = setup();
  const res = await run(click("menu:mt:same"));
  assert.equal(res.type, 7);
  assert.match(res.data.embeds[0].title, /Nothing to continue/);
});
