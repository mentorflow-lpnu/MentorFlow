import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIcs, escapeText, foldLine, icsTime } from "../src/ics.js";
import { calendarLink, handleCalendarInteraction, publicBase, serveCalendar } from "../src/calendar-service.js";
import { toFirestoreFields } from "../../common/src/firestore.js";
import { createMockApi, httpFor, mockEnv } from "../../../test/support/mock-api.mjs";

const GUILD = "1574127238893535302", DEV = "1574140510774493337", QA = "1574140718677626941", MENTOR_ROLE = "800";
const NOW = "2026-12-14T08:00:00Z"; // Monday 10:00 in Kyiv
const PUBLIC = "https://bot.example.app";

function setup() {
  const mock = createMockApi();
  mock.state.roles = [{ id: GUILD, name: "@everyone" }, { id: DEV, name: "student_developer" }, { id: QA, name: "student_qa" }];
  mock.state.members = [{ user: { id: "111", username: "olena", global_name: "Olena" } }];
  const meeting = (id, fields) => mock.state.docs.set(`meetings/${id}`, toFirestoreFields({ active: true, zoomUrl: "https://zoom.us/j/1", ...fields }));
  meeting("daily", { type: "weekly", title: "Daily", description: "Status, blockers", startDate: "2026-12-01", endDate: "2026-12-31",
    slots: [{ weekday: "tue", time: "15:00", roleIds: [DEV], userIds: ["111"] }] });
  meeting("qa", { type: "weekly", title: "QA sync", startDate: "2026-12-01", endDate: "2026-12-31", slots: [{ weekday: "wed", time: "12:00", roleIds: [QA], userIds: [] }] });
  meeting("demo", { type: "once", title: "Demo", slots: [{ date: "2026-12-18", time: "17:00", roleIds: [GUILD], userIds: [] }] });
  meeting("old", { active: false, type: "once", title: "Old", slots: [{ date: "2026-12-16", time: "10:00", roleIds: [DEV], userIds: [] }] });
  mock.state.docs.set("meeting_exceptions/daily_2026-12-22", toFirestoreFields({ meetingId: "daily", date: "2026-12-22", action: "cancel" }));
  mock.state.docs.set("meeting_exceptions/daily_2026-12-29", toFirestoreFields({ meetingId: "daily", date: "2026-12-29", action: "move", newDate: "2026-12-30", newTime: "16:30" }));
  const env = { ...mockEnv("http://mock"), MENTOR_ROLE_ID: MENTOR_ROLE, WEBHOOK_URL: `${PUBLIC}/` };
  const ctx = (now = NOW, e = env) => ({ http: httpFor(mock), env: e, now: new Date(now) });
  const mentor = { member: { user: { id: "1", username: "mentor" }, roles: [MENTOR_ROLE], permissions: "0" }, guild_id: GUILD, message: { id: "menu", flags: 64 } };
  const click = (customId, data = {}, who = mentor, e) => handleCalendarInteraction(ctx(NOW, e), { type: 3, ...who, data: { custom_id: customId, component_type: 2, ...data } });
  const pickRole = (id, name) => click("cal:role", { component_type: 6, values: [id], resolved: { roles: { [id]: { id, name } } } });
  const feed = (query, now) => serveCalendar(ctx(now), query);
  return { mock, env, click, pickRole, feed };
}
const keyOf = (res) => /key=([\w-]+)/.exec(res.data.embeds[0].description)[1];
const events = (ics) => ics.split("BEGIN:VEVENT").slice(1).map((e) => Object.fromEntries(
  e.replace(/\r\n /g, "").split("\r\n").filter((l) => l.includes(":")).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)])));

test("ics: escaping, UTC times, folding at 75 octets without splitting a character", () => {
  assert.equal(escapeText("a,b;c\\d\nnext"), "a\\,b\\;c\\\\d\\nnext");
  assert.equal(icsTime("2026-12-15T13:00:00.000Z"), "20261215T130000Z");
  const folded = foldLine(`DESCRIPTION:${"ї".repeat(60)}`).split("\r\n");
  assert.ok(folded.every((l) => Buffer.byteLength(l) <= 75), "every physical line ≤ 75 octets");
  assert.ok(folded.slice(1).every((l) => l.startsWith(" ")));
  assert.equal(folded.map((l, i) => (i ? l.slice(1) : l)).join(""), `DESCRIPTION:${"ї".repeat(60)}`);
  const ics = buildIcs([], { name: "MentorFlow · x", timezone: "Europe/Kyiv", now: new Date(NOW) });
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});

test("menu: the role picker, then a permanent link; New link replaces the key", async () => {
  const { mock, click, pickRole } = setup();
  const open = await click("cal:open");
  assert.equal(open.type, 7, "replaces the menu message");
  assert.equal(open.data.embeds[0].title, "🗓 Calendar export");
  assert.equal(open.data.components[0].components[0].custom_id, "cal:role");

  const first = await pickRole(DEV, "student_developer");
  assert.equal(first.data.embeds[0].title, "🗓 Calendar: @student_developer");
  const key = keyOf(first);
  assert.match(first.data.embeds[0].description, new RegExp(`${PUBLIC}/webhook/mentorflow/calendar\\?id=${DEV}&key=${key}`));
  assert.equal(first.data.components[0].components[0].url.endsWith(key), true, "Download .ics opens the same link");
  assert.equal(keyOf(await pickRole(DEV, "student_developer")), key, "the link is permanent");
  assert.deepEqual([mock.doc(`calendars/${DEV}`).roleId, mock.doc(`calendars/${DEV}`).guildId], [DEV, GUILD]);

  const reset = await click(`cal:reset:${DEV}`);
  assert.notEqual(keyOf(reset), key);
  assert.match(reset.data.embeds[0].description, /The old one no longer works/);
  assert.equal(reset.data.embeds[0].title, "🗓 Calendar: @student_developer");
  assert.deepEqual(mock.docs("events").filter((e) => e.source === "calendar").map((e) => e.type), ["calendar_link_opened", "calendar_link_opened", "calendar_link_reset"]);
});

test("menu: no access, no public address", async () => {
  const { env, click } = setup();
  const student = { member: { user: { id: "5", username: "s" }, roles: [] }, guild_id: GUILD, message: { id: "menu", flags: 64 } };
  assert.match((await click("cal:open", {}, student)).data.content, /No access/);
  const { WEBHOOK_URL, ...noUrl } = env;
  assert.match((await click("cal:pick:all", {}, undefined, noUrl)).data.embeds[0].description, /public address is unknown/);
  assert.equal(publicBase({ MF_PUBLIC_URL: "https://x.app/webhook/" }), "https://x.app", "MF_PUBLIC_URL wins, a trailing /webhook is dropped");
  assert.equal(calendarLink({ WEBHOOK_URL: "https://y.app/" }, { id: "all", key: "k" }), "https://y.app/webhook/mentorflow/calendar?id=all&key=k");
});

test("feed: the role's meetings expanded, exceptions applied, @everyone included, participants as text", async () => {
  const { click, pickRole, feed } = setup();
  const key = keyOf(await pickRole(DEV, "student_developer"));
  const res = await feed({ id: DEV, key });
  assert.equal(res.status, 200);
  assert.equal(res.contentType, "text/calendar; charset=utf-8");
  assert.equal(res.disposition, 'attachment; filename="mentorflow-student_developer.ics"');
  assert.match(res.body, /X-WR-CALNAME:MentorFlow · @student_developer\r\n/);
  const ev = events(res.body);
  assert.deepEqual(ev.map((e) => [e.SUMMARY, e.DTSTART]), [
    ["Daily", "20261201T130000Z"], // the last 30 days stay in the calendar
    ["Daily", "20261208T130000Z"],
    ["Daily", "20261215T130000Z"],
    ["Demo", "20261218T150000Z"],
    ["Daily", "20261230T143000Z"], // moved from Tue 29th 15:00 to Wed 30th 16:30 Kyiv
  ], "Tue 22nd is cancelled; QA sync and the inactive meeting are not in this calendar");
  assert.equal(ev[0].DTEND, "20261201T140000Z");
  assert.equal(ev[0].UID, "daily_2026-12-01_1500@mentorflow");
  assert.equal(ev[0].LOCATION, "https://zoom.us/j/1");
  assert.equal(ev[0].DESCRIPTION, "Status\\, blockers\\n\\nZoom: https://zoom.us/j/1\\n\\nParticipants: @student_developer\\, Olena");
  assert.match(ev[3].DESCRIPTION, /Participants: everyone$/);

  const allKey = keyOf(await click("cal:pick:all"));
  const all = await feed({ id: "all", key: allKey });
  assert.deepEqual(events(all.body).map((e) => e.SUMMARY), ["Daily", "QA sync", "Daily", "QA sync", "Daily", "QA sync", "Demo", "QA sync", "QA sync", "Daily"]);
  assert.equal(all.disposition, 'attachment; filename="mentorflow-all.ics"');
});

test("feed: a wrong, old or missing key and an unknown calendar are refused", async () => {
  const { click, pickRole, feed } = setup();
  const key = keyOf(await pickRole(DEV, "student_developer"));
  assert.equal((await feed({ id: DEV, key: "nope" })).status, 403);
  assert.equal((await feed({ id: DEV })).status, 403);
  assert.equal((await feed({ id: QA, key })).status, 403, "a key works only for its own calendar");
  assert.equal((await feed({ id: "../settings", key })).status, 404);
  await click(`cal:reset:${DEV}`);
  assert.equal((await feed({ id: DEV, key })).status, 403, "the old key stops working after New link");
});
