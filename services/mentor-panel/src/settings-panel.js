// Settings: one document settings/main (docs/schema/settings.md). Only stored values are written;
// defaults from services/common/src/settings.js fill the rest. A change applies to the next run of every part.
import { defaultSettings, mergeSettings } from "../../common/src/settings.js";
import { backBtn, bar, btn, channelSelect, errorList, modal, roleSelect, screen, stringSelect, Style, textInput } from "./ui.js";
import { isTimeZone, parseDate, parsePositiveInt, parseReminders, parseUrl } from "./parse.js";
import { formLink, postFeedbackForm } from "../../feedback/src/mailing.js";

const CHANNELS = [
  ["prReview", "PR review"],
  ["meetings", "Meetings"],
  ["general", "General"],
  ["mentorPanel", "Mentor feedback"],
];

async function storedSettings(p) {
  const { id, ...rest } = (await p.fs.get("settings/main")) ?? {};
  return rest;
}

async function writeSection(p, section, changes) {
  const stored = await storedSettings(p);
  const next = { ...(stored[section] ?? {}), ...changes };
  await p.fs.update("settings/main", { [section]: next });
  stored[section] = next;
  p.settings = mergeSettings(defaultSettings(p.env), stored);
  await p.log("settings_changed", { section, fields: Object.keys(changes) });
  return stored;
}

// writeSection replaces p.settings, so the PR screen is built only after the write.
async function savePr(p, changes, notes) {
  const stored = await writeSection(p, "pr", changes);
  return prScreen(p.settings, stored, notes);
}

const ch = (id) => (id ? `<#${id}>` : "not set");
const link = (url) => url || "not set";

function overviewScreen(s, notes = "") {
  const labels = Object.entries(s.pr.labelRoles ?? {}).map(([l, r]) => `\`${l}\` → <@&${r}>`).join(", ");
  const e = s.pr.emojis ?? {};
  return screen("⚙️ Settings", notes ? `⚠️ ${notes}` : "Changes apply right away, without code changes.", [
    bar(
      btn("Channels", "menu:set:ch", { style: Style.PRIMARY }),
      btn("PR", "menu:set:pr", { style: Style.PRIMARY }),
      btn("Meetings", "menu:set:mtform", { style: Style.PRIMARY }),
      btn("Feedback", "menu:set:fbform", { style: Style.PRIMARY }),
    ),
    bar(backBtn("menu:home"), btn("📝 Send the feedback form", "menu:set:fbask")),
  ], {
    fields: [
      { name: "Channels", value: CHANNELS.map(([k, name]) => `${name}: ${ch(s.channels[k])}`).join("\n") },
      { name: "PR", value: [
        `Tasks sheet: ${link(s.pr.tasksSheetUrl)}`,
        `Label → role: ${labels || "none"}`,
        `Default roles: ${(s.pr.defaultRoleIds ?? []).map((r) => `<@&${r}>`).join(" ") || "none"}`,
        `Resend after: ${s.pr.resendAfterHours} h`,
        `Emojis: approved ${e.approved}, merged ${e.merged}, changes requested ${e.changesRequested}`,
      ].join("\n") },
      { name: "Meetings", value: `Reminders: ${s.meetings.reminders.join(", ")} min before\nTime zone: ${s.meetings.timezone}` },
      { name: "Feedback", value: [
        `Form: ${link(s.feedback?.formUrl)}`,
        `Dashboard: ${link(s.feedback?.dashboardUrl)}`,
        `Negative when the average ≤ ${s.feedback?.negativeAverage ?? 2}`,
        `Sprint end: ${s.feedback?.sprintEndDate || "not set"}`,
      ].join("\n") },
    ],
  });
}

function channelsScreen(s) {
  return screen("⚙️ Settings · Channels", "Pick a channel in each list; it is saved right away.", [
    ...CHANNELS.map(([k, name]) => channelSelect(`menu:set:chsel:${k}`, s.channels[k], { placeholder: `${name} channel` })),
    bar(backBtn("menu:set")),
  ]);
}

function prScreen(s, stored, notes = "") {
  const ownLabels = Object.keys(stored.pr?.labelRoles ?? {});
  const all = Object.entries(s.pr.labelRoles ?? {});
  return screen("⚙️ Settings · PR", [
    notes ? `⚠️ ${notes}\n` : "",
    `**Label → role:** ${all.length ? "" : "none"}`,
    ...all.map(([l, r]) => `\`${l}\` → <@&${r}>${ownLabels.includes(l) ? "" : " _(from .env)_"}`),
    "\nThe list below sets the roles mentioned when no PR label matches.",
  ].join("\n"), [
    roleSelect("menu:set:prdef", s.pr.defaultRoleIds, { placeholder: "Default roles" }),
    bar(btn("Sheet, hours, emojis", "menu:set:prvals", { style: Style.PRIMARY }), btn("Add or change a label", "menu:set:lbl")),
    ownLabels.length ? stringSelect("menu:set:lbldel", ownLabels.map((l) => ({ label: l, value: l })), { placeholder: "Remove a label" }) : null,
    bar(backBtn("menu:set")),
  ]);
}

export async function settingsSection(p, action, args) {
  const s = p.settings;
  switch (action) {
    case "": return overviewScreen(s);
    case "ch": return channelsScreen(s);
    case "chsel": {
      const key = CHANNELS.find(([k]) => k === args[0])?.[0];
      if (key) await writeSection(p, "channels", { [key]: p.values[0] ?? null });
      return channelsScreen(p.settings);
    }
    case "pr": return prScreen(s, await storedSettings(p));
    case "prdef": return savePr(p, { defaultRoleIds: p.values });
    case "prvals": {
      const e = s.pr.emojis ?? {};
      return modal("menu:set:prform", "PR settings", [
        textInput("sheet", "Tasks sheet link", { value: s.pr.tasksSheetUrl, placeholder: "https://docs.google.com/spreadsheets/…", max: 300 }),
        textInput("hours", "Resend available after, hours", { required: true, value: s.pr.resendAfterHours, max: 3 }),
        textInput("approved", "Emoji: approved", { required: true, value: e.approved, max: 20 }),
        textInput("merged", "Emoji: merged", { required: true, value: e.merged, max: 20 }),
        textInput("changes", "Emoji: changes requested", { required: true, value: e.changesRequested, max: 20 }),
      ]);
    }
    case "prform": {
      const f = p.form, errors = [], changes = {};
      if (f.sheet && !parseUrl(f.sheet)) errors.push("The sheet link must start with https://");
      else changes.tasksSheetUrl = f.sheet || null;
      const hours = parsePositiveInt(f.hours, 168);
      if (hours) changes.resendAfterHours = hours; else errors.push("Hours must be a number from 1 to 168.");
      if (f.approved && f.merged && f.changes) changes.emojis = { approved: f.approved, merged: f.merged, changesRequested: f.changes };
      return savePr(p, changes, errorList(errors));
    }
    case "lbl":
      return modal("menu:set:lblform", "Label → role", [
        textInput("label", "GitHub label", { required: true, placeholder: "dev", max: 50 }),
      ]);
    case "lblform": {
      const label = String(p.form.label ?? "").trim().toLowerCase();
      if (!label) return prScreen(s, await storedSettings(p), "The label is empty.");
      return screen(`⚙️ Label \`${label}\``, "Pick the role mentioned on PR cards with this label.", [
        roleSelect(`menu:set:lblrole:${label}`, s.pr.labelRoles?.[label] ? [s.pr.labelRoles[label]] : [], { placeholder: "Role", min: 1, max: 1 }),
        bar(backBtn("menu:set:pr")),
      ]);
    }
    case "lblrole": {
      const label = args.join(":"), role = p.values[0];
      const stored = await storedSettings(p);
      if (!label || !role) return prScreen(s, stored);
      return savePr(p, { labelRoles: { ...(stored.pr?.labelRoles ?? {}), [label]: role } });
    }
    case "lbldel": {
      const stored = await storedSettings(p);
      const labelRoles = { ...(stored.pr?.labelRoles ?? {}) };
      delete labelRoles[p.values[0]];
      return savePr(p, { labelRoles });
    }
    case "mtform":
      return modal("menu:set:mtsave", "Meeting settings", [
        textInput("reminders", "Default reminders, minutes before", { required: true, value: s.meetings.reminders.join(", "), max: 40 }),
        textInput("timezone", "Time zone", { required: true, value: s.meetings.timezone, placeholder: "Europe/Kyiv", max: 60 }),
      ]);
    case "mtsave": {
      const errors = [], changes = {};
      const reminders = parseReminders(p.form.reminders);
      if (reminders?.length) changes.reminders = reminders; else errors.push("Reminders must be minutes separated by commas, for example 30, 5.");
      if (isTimeZone(p.form.timezone)) changes.timezone = p.form.timezone; else errors.push("Unknown time zone. Example: Europe/Kyiv.");
      if (Object.keys(changes).length) await writeSection(p, "meetings", changes);
      return overviewScreen(p.settings, errorList(errors));
    }
    case "fbform": {
      const fb = s.feedback ?? {};
      return modal("menu:set:fbsave", "Feedback settings", [
        textInput("form", "Google Form link", { value: fb.formUrl, max: 300 }),
        textInput("dashboard", "Dashboard link", { value: fb.dashboardUrl, max: 300 }),
        textInput("average", "Negative when the average is ≤", { required: true, value: fb.negativeAverage ?? 2, max: 4 }),
        textInput("sprint", "Sprint end date", { value: fb.sprintEndDate, placeholder: "YYYY-MM-DD or DD.MM.YYYY", max: 10 }),
      ]);
    }
    case "fbsave": {
      const f = p.form, errors = [], changes = {};
      if (f.form && !parseUrl(f.form)) errors.push("The form link must start with https://"); else changes.formUrl = f.form || null;
      if (f.dashboard && !parseUrl(f.dashboard)) errors.push("The dashboard link must start with https://"); else changes.dashboardUrl = f.dashboard || null;
      const avg = Number(String(f.average ?? "").replace(",", "."));
      if (Number.isFinite(avg) && avg >= 1 && avg <= 5) changes.negativeAverage = avg; else errors.push("The threshold must be a number from 1 to 5.");
      const sprint = f.sprint ? parseDate(f.sprint) : null;
      if (f.sprint && !sprint) errors.push("The sprint end date must look like 2026-12-19 or 19.12.2026."); else changes.sprintEndDate = sprint;
      await writeSection(p, "feedback", changes);
      return overviewScreen(p.settings, errorList(errors));
    }
    // the form for the current sprint, before its end date; the scheduled mailing then skips that sprint
    case "fbask": {
      const fb = s.feedback ?? {}, sprint = fb.sprintEndDate || p.today;
      if (!fb.formUrl) return overviewScreen(s, "Set the Google Form link first (Feedback).");
      if (!s.channels.general) return overviewScreen(s, "Set the General channel first (Channels).");
      return screen("📝 Send the feedback form", [
        `Post the form to ${ch(s.channels.general)} now, for the sprint ending **${sprint}**?`,
        `Link: ${formLink(fb.formUrl, sprint)}`,
      ].join("\n"), [
        bar(btn("Send", "menu:set:fbsend", { style: Style.SUCCESS }), backBtn("menu:set")),
      ]);
    }
    case "fbsend": {
      const sprint = s.feedback?.sprintEndDate || p.today;
      const res = await postFeedbackForm(p, sprint, "panel");
      if (res.error) return overviewScreen(s, res.error);
      return screen("📝 Feedback form sent", `Posted to ${ch(res.channelId)} for the sprint ending **${sprint}**.`, [bar(backBtn("menu:set"))]);
    }
  }
  return overviewScreen(s);
}
