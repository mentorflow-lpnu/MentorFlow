// Feedback form (feature 3): creates the Google Form and sends every response to n8n (webhook mentorflow/feedback).
// Install: script.google.com -> New project -> paste this file -> fill CONFIG -> run setup() -> grant permissions.
// setup() creates the form once (later runs reuse it), installs the submit trigger and logs the links.
// Guide: docs/guides/feedback-form.md

const CONFIG = {
  webhookUrl: "https://<n8n host>/webhook/mentorflow/feedback",
  secret: "<MF_FEEDBACK_SECRET, or MF_TASKS_SECRET when it is empty>",
  project: "MentorFlow",
  title: "MentorFlow · Sprint feedback",
};

// [text in the form, value sent to n8n]: the texts can be translated, the values must stay
const ROLES = [
  ["Developer", "Developer"], ["Designer", "Designer"], ["QA", "QA"], ["QC", "QC"],
  ["DevOps", "DevOps"], ["Architect", "Architect"], ["Other", "Other"],
];
const CRITERIA = [
  ["Processes: how convenient the dailies, reviews and planning are", "processes"],
  ["Architecture: how well thought out the project architecture is", "architecture"],
  ["Task interest: how interesting the tasks were", "taskInterest"],
  ["Growth: how much the project improved your skills", "growth"],
  ["Team: satisfaction with the team", "team"],
  ["Mentor: satisfaction with the mentor", "mentor"],
  ["Project overall: overall satisfaction with the project", "overall"],
];
const DIFFICULTY = [["Too easy", "easy"], ["Just right", "ok"], ["Too hard", "hard"]];
const CONSENT = [
  ["No", "no"],
  ["Yes, to discuss the feedback", "discuss"],
  ["Yes, send me offers (internships, courses)", "offers"],
  ["Yes, both", "both"],
];
const OPEN = [
  ["What did you like most?", "liked"],
  ["What should be improved in the project?", "improveProject"],
  ["What should be improved in the processes?", "improveProcesses"],
  ["Ideas for future projects", "ideas"],
  ["General comment", "comment"],
];

function setup() {
  const props = PropertiesService.getScriptProperties();
  const form = props.getProperty("formId") ? FormApp.openById(props.getProperty("formId")) : createForm_(props);
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "onFormSubmit")
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("onFormSubmit").forForm(form).onFormSubmit().create();
  Logger.log("Edit the form: " + form.getEditUrl());
  Logger.log("Mentor panel -> Settings -> Feedback -> Google Form link: " + props.getProperty("prefilledUrl"));
}

function onFormSubmit(e) {
  send_(payload_(e.response));
}

// check: sends the latest response again (n8n answers "duplicate" for a response it already has)
function sendLastResponse() {
  const responses = form_().getResponses();
  if (!responses.length) return Logger.log("No responses yet");
  send_(payload_(responses[responses.length - 1]));
}

// after n8n was offline: sends every response; the ones already saved are skipped by n8n
function resendAll() {
  form_().getResponses().forEach((r) => send_(payload_(r)));
}

function createForm_(props) {
  const form = FormApp.create(CONFIG.title);
  form.setDescription("About 3 minutes. Leave the name empty to stay anonymous: the mentor sees only the answers.")
    .setCollectEmail(false)
    .setProgressBar(true)
    .setAllowResponseEdits(false)
    .setConfirmationMessage("Thank you! Your feedback helps make the next sprint better.");
  try { form.setRequireLogin(false); } catch (err) {} // only on Google Workspace accounts

  const items = {};
  const keep = (item, key) => { items[item.getId()] = key; return item; };

  // 1. About you
  keep(form.addMultipleChoiceItem().setTitle("Your role in the project").setRequired(true)
    .setHelpText("Required to compare ratings of different roles; it does not reveal you.")
    .setChoiceValues(ROLES.map((r) => r[0])), "role");
  keep(form.addTextItem().setTitle("Full name").setHelpText("Leave it empty to stay anonymous."), "name");
  // Google Forms has no hidden fields: the sprint is filled in by the link from Discord
  const sprint = keep(form.addTextItem().setTitle("Sprint").setHelpText("Filled in by the link from Discord, don't change it."), "sprint");

  // 2. Ratings
  form.addPageBreakItem().setTitle("Ratings").setHelpText("1 — very bad, 5 — excellent");
  keep(form.addGridItem().setTitle("Rate the sprint").setRequired(true)
    .setRows(CRITERIA.map((c) => c[0])).setColumns(["1", "2", "3", "4", "5"]), "ratings");
  keep(form.addMultipleChoiceItem().setTitle("Task difficulty").setRequired(true)
    .setChoiceValues(DIFFICULTY.map((d) => d[0])), "difficulty");
  keep(form.addScaleItem().setTitle("Would you recommend such a project to friends?")
    .setBounds(0, 10).setLabels("Definitely not", "Definitely yes"), "nps");

  // 3. Open questions
  form.addPageBreakItem().setTitle("Open questions").setHelpText("All optional.");
  OPEN.forEach((q) => keep(form.addParagraphTextItem().setTitle(q[0]), "answer:" + q[1]));

  // 4. Contact: "No" submits the form, any "Yes…" opens the required contact field
  form.addPageBreakItem().setTitle("Contact");
  const consent = keep(form.addMultipleChoiceItem().setTitle("May we contact you?").setRequired(true)
    .setHelpText("If you leave a contact, your feedback is no longer anonymous."), "consent");
  const contactPage = form.addPageBreakItem().setTitle("Your contact");
  keep(form.addTextItem().setTitle("Email or Discord name").setRequired(true), "contact");
  consent.setChoices(CONSENT.map((c) =>
    c[1] === "no" ? consent.createChoice(c[0], FormApp.PageNavigationType.SUBMIT) : consent.createChoice(c[0], contactPage)));

  const prefilled = form.createResponse().withItemResponse(sprint.createResponse("{sprint}")).toPrefilledUrl();
  props.setProperties({ formId: form.getId(), items: JSON.stringify(items), prefilledUrl: prefilled });
  return form;
}

function form_() {
  const id = PropertiesService.getScriptProperties().getProperty("formId");
  if (!id) throw new Error("Run setup() first");
  return FormApp.openById(id);
}

const code_ = (pairs, text) => (pairs.find((p) => p[0] === text) || [null, text])[1];

function payload_(response) {
  const items = JSON.parse(PropertiesService.getScriptProperties().getProperty("items") || "{}");
  const out = {
    secret: CONFIG.secret, responseId: response.getId(), submittedAt: response.getTimestamp().toISOString(),
    project: CONFIG.project, role: "", name: "", sprint: "", ratings: {}, difficulty: "", nps: "",
    answers: {}, consent: "no", contact: "",
  };
  response.getItemResponses().forEach((r) => {
    const key = items[r.getItem().getId()];
    const value = r.getResponse();
    if (!key) return;
    if (key === "ratings") CRITERIA.forEach((c, i) => { out.ratings[c[1]] = Number(value[i]) || null; });
    else if (key === "role") out.role = code_(ROLES, value);
    else if (key === "difficulty") out.difficulty = code_(DIFFICULTY, value);
    else if (key === "consent") out.consent = code_(CONSENT, value);
    else if (key.indexOf("answer:") === 0) out.answers[key.slice(7)] = String(value);
    else out[key] = String(value);
  });
  return out;
}

function send_(payload) {
  const res = UrlFetchApp.fetch(CONFIG.webhookUrl, {
    method: "post", contentType: "application/json", payload: JSON.stringify(payload), muteHttpExceptions: true,
  });
  Logger.log(payload.responseId + " -> " + res.getResponseCode() + " " + res.getContentText().slice(0, 200));
}
