import { code, respond, webhook, workflow } from "../../scripts/n8n.mjs";

const SERVICE = ["services/feedback/src/feedback-service.js"];
const INTERNAL = ["services/discord-router/src/router.js", ...SERVICE];

const hourly = (name, position) => ({
  name, type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position,
  parameters: { rule: { interval: [{ field: "hours", hoursInterval: 1 }] } },
});

export default () => [
  // the Google Form's Apps Script posts every response here (the shared secret is in the body) and logs the answer
  workflow("mfFeedbackIntake", "MentorFlow · Feedback: form responses", [
    webhook("Google Form", [0, 0], "feedback", { respond: true }),
    code("Save response", [240, 0], SERVICE, `
const result = await handleFeedback(ctx, $input.first().json.body);
const status = result.error === "bad secret" ? 403 : result.error ? 400 : 200;
return [{ json: { status, response: result } }];
`),
    respond("Reply", [480, 0]),
  ], [["Google Form", "Save response"], ["Save response", "Reply"]]),

  workflow("mfFeedbackMailing", "MentorFlow · Feedback: form on the sprint end", [
    hourly("Every hour", [0, 0]),
    webhook("Manual tick", [0, 200], "feedback/tick"),
    code("Send the form", [240, 0], INTERNAL, `
// the manual tick is for tests and demos: protected by the internal secret; "now" is accepted only with MF_ALLOW_NOW=true
const input = $input.first().json;
if (input.headers) {
  if (!isInternalCall(input.headers, ctx.env)) return [{ json: { error: "forbidden" } }];
  if (input.body?.now && ctx.env.MF_ALLOW_NOW === "true") ctx.now = new Date(input.body.now);
}
return [{ json: await feedbackTick(ctx) }];
`),
  ], [["Every hour", "Send the form"], ["Manual tick", "Send the form"]]),
];
