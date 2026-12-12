// A Google Form response (sent by apps-script/feedback-form.gs) → a feedback document (docs/schema/feedback.md).

export const CRITERIA = [
  ["processes", "Processes"],
  ["architecture", "Architecture"],
  ["taskInterest", "Task interest"],
  ["growth", "Growth"],
  ["team", "Team"],
  ["mentor", "Mentor"],
  ["overall", "Project overall"],
];
export const FEEDBACK_ROLES = ["Developer", "Designer", "QA", "QC", "DevOps", "Architect", "Other"];
export const DIFFICULTY_LABELS = { easy: "too easy", ok: "just right", hard: "too hard" };
export const CONSENT_LABELS = { no: "no", discuss: "yes, to discuss the feedback", offers: "yes, send me offers", both: "yes, both" };
export const OPEN_QUESTIONS = [
  ["liked", "What did you like most?"],
  ["improveProject", "What should be improved in the project?"],
  ["improveProcesses", "What should be improved in the processes?"],
  ["ideas", "Ideas for future projects"],
  ["comment", "General comment"],
];
// one of these at 1 makes a response negative whatever the average
const CRITICAL = ["team", "mentor", "overall"];
const TEXT_MAX = 2000;

const clean = (v, max) => String(v ?? "").trim().slice(0, max);
const round2 = (n) => Math.round(n * 100) / 100;

function difficultyCode(v) {
  const s = clean(v, 40).toLowerCase();
  if (DIFFICULTY_LABELS[s]) return s;
  if (s.includes("easy")) return "easy";
  if (s.includes("hard")) return "hard";
  if (s.includes("right")) return "ok";
  return null;
}

function consentCode(v) {
  const s = clean(v, 80).toLowerCase();
  if (CONSENT_LABELS[s]) return s;
  if (s.includes("both")) return "both";
  if (s.includes("offer")) return "offers";
  if (s.includes("discuss")) return "discuss";
  return "no";
}

// the prefilled link carries the sprint; an unfilled placeholder or an empty field falls back to the current sprint
function sprintOf(v, settings) {
  const s = clean(v, 40);
  if (s && !/[{}]|%7b/i.test(s) && /^[\w .:-]+$/.test(s)) return s;
  return settings.feedback?.sprintEndDate || "";
}

export function negativeReasons(doc, threshold = 2) {
  const reasons = [];
  if (doc.average <= threshold) reasons.push(`average ${doc.average} ≤ ${threshold}`);
  for (const [key, label] of CRITERIA) if (CRITICAL.includes(key) && doc[key] === 1) reasons.push(`${label} = 1`);
  return reasons;
}

// → { doc } or { errors }; every field is always present, so Grafana queries never miss one
export function normalizeFeedback(body, now, settings) {
  const errors = [];
  const ratings = {};
  for (const [key, label] of CRITERIA) {
    const n = Number(body?.ratings?.[key]);
    if (Number.isInteger(n) && n >= 1 && n <= 5) ratings[key] = n;
    else errors.push(`${label}: a rating from 1 to 5 is required`);
  }
  const difficulty = difficultyCode(body?.difficulty);
  if (!difficulty) errors.push("Task difficulty is required");
  if (errors.length) return { errors };

  const roleIn = clean(body?.role, 40);
  const role = FEEDBACK_ROLES.find((r) => r.toLowerCase() === roleIn.toLowerCase()) ?? "Other";
  const npsIn = String(body?.nps ?? "").trim();
  const nps = npsIn !== "" && Number.isInteger(Number(npsIn)) && +npsIn >= 0 && +npsIn <= 10 ? Number(npsIn) : null;
  const consent = consentCode(body?.consent);
  const contact = consent === "no" ? "" : clean(body?.contact, 200);
  const name = clean(body?.name, 100);
  const submitted = new Date(body?.submittedAt);
  const id = clean(body?.responseId, 120).replace(/[^\w-]/g, "_") || `r_${now.getTime()}`;
  const average = round2(Object.values(ratings).reduce((a, b) => a + b, 0) / CRITERIA.length);

  const doc = {
    id,
    submittedAt: Number.isNaN(+submitted) ? now : submitted,
    receivedAt: now,
    project: clean(body?.project, 60),
    sprint: sprintOf(body?.sprint, settings),
    role,
    name,
    anonymous: !name && !contact,
    ...ratings,
    average,
    difficulty,
    nps,
    ...Object.fromEntries(OPEN_QUESTIONS.map(([key]) => [key, clean(body?.answers?.[key], TEXT_MAX)])),
    contactConsent: consent,
    contact,
  };
  const reasons = negativeReasons(doc, settings.feedback?.negativeAverage ?? 2);
  doc.negative = reasons.length > 0;
  doc.negativeReasons = reasons.join("; ");
  doc.cardMessageId = "";
  return { doc };
}
