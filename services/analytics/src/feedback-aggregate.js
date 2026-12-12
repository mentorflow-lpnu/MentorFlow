// Feedback numbers for the Grafana feedback dashboard (docs/schema/analytics.md#feedback).
// FireQL can't group or count, so everything a panel shows is computed here from `feedback`.
import { CRITERIA } from "../../feedback/src/feedback-form.js";

export const FEEDBACK_LIST_LIMIT = 50; // rows in the negative / open answers / contacts tables
const OPEN_KEYS = ["liked", "improveProject", "improveProcesses", "ideas", "comment"];

const hundredths = (n) => Math.round(n * 100) / 100;
const mean = (xs) => (xs.length ? hundredths(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);

// Net Promoter Score: % of 9–10 minus % of 0–6 among the answers, −100…100
export function npsScore(values) {
  const answered = values.filter((v) => Number.isInteger(v));
  if (!answered.length) return 0;
  return pct(answered.filter((v) => v >= 9).length - answered.filter((v) => v <= 6).length, answered.length);
}

// only responses saved by the intake (an older test document without ratings is skipped)
const isResponse = (d) => CRITERIA.every(([key]) => Number.isInteger(d[key]) && d[key] >= 1 && d[key] <= 5);
const time = (d) => new Date(d.submittedAt).getTime();
const byNewest = (a, b) => time(b) - time(a);

function criteriaAverages(group) {
  return Object.fromEntries(CRITERIA.map(([key]) => [key, mean(group.map((d) => d[key]))]));
}

function groupBy(docs, keyOf) {
  const groups = new Map();
  for (const d of docs) {
    const k = keyOf(d);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  return groups;
}

// the sprint is its end date; the time axis is midnight of that day (UTC is enough for a sprint trend)
const sprintDay = (sprint, docs) => (/^\d{4}-\d{2}-\d{2}$/.test(sprint) ? new Date(`${sprint}T00:00:00Z`) : new Date(Math.min(...docs.map(time))));
const docId = (s) => (s || "none").replace(/[^\w-]/g, "_");

export function feedbackAggregate(feedback, now) {
  const docs = feedback.filter(isResponse).sort(byNewest);
  const nps = docs.map((d) => d.nps);
  const difficulty = (code) => docs.filter((d) => d.difficulty === code).length;

  const summary = {
    updatedAt: now,
    responses: docs.length,
    anonymousPct: pct(docs.filter((d) => d.anonymous).length, docs.length),
    average: mean(docs.map((d) => d.average)),
    nps: npsScore(nps),
    npsAnswers: nps.filter((v) => Number.isInteger(v)).length,
    negative: docs.filter((d) => d.negative).length,
    difficultyEasy: difficulty("easy"),
    difficultyOk: difficulty("ok"),
    difficultyHard: difficulty("hard"),
    lastResponseAt: docs.length ? new Date(docs[0].submittedAt) : now,
  };

  const criteria = CRITERIA.map(([key, label], i) => ({
    id: key, position: i + 1, criterion: label,
    average: mean(docs.map((d) => d[key])),
    ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`n${n}`, docs.filter((d) => d[key] === n).length])),
  }));

  const sprints = [...groupBy(docs, (d) => d.sprint || "").entries()].map(([sprint, group]) => ({
    id: docId(sprint), sprint: sprint || "no sprint", day: sprintDay(sprint, group),
    responses: group.length, average: mean(group.map((d) => d.average)), nps: npsScore(group.map((d) => d.nps)),
    negative: group.filter((d) => d.negative).length, ...criteriaAverages(group),
  }));

  const roles = [...groupBy(docs, (d) => d.role).entries()].map(([role, group]) => ({
    id: docId(role), role, responses: group.length, average: mean(group.map((d) => d.average)), ...criteriaAverages(group),
  }));

  const row = (d) => ({ id: d.id, submittedAt: new Date(d.submittedAt), sprint: d.sprint || "", role: d.role, name: d.name || "anonymous" });
  const negative = docs.filter((d) => d.negative).slice(0, FEEDBACK_LIST_LIMIT).map((d) => ({
    ...row(d), average: d.average, reasons: d.negativeReasons,
    improveProject: d.improveProject, improveProcesses: d.improveProcesses, comment: d.comment,
  }));
  const answers = docs.filter((d) => OPEN_KEYS.some((k) => d[k])).slice(0, FEEDBACK_LIST_LIMIT).map((d) => ({
    ...row(d), ...Object.fromEntries(OPEN_KEYS.map((k) => [k, d[k] || ""])),
  }));
  const contacts = docs.filter((d) => d.contactConsent !== "no" && d.contact).slice(0, FEEDBACK_LIST_LIMIT).map((d) => ({
    ...row(d), consent: d.contactConsent, contact: d.contact,
  }));

  return { summary, criteria, sprints, roles, negative, answers, contacts };
}
