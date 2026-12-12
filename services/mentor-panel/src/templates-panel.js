// Templates: presets for new meetings (`templates` collection). List, view, New, Edit, Delete, starter set.
import { backBtn, bar, btn, doneScreen, errorList, modal, roleSelect, screen, stringSelect, Style, textInput, userSelect, mentionList } from "./ui.js";
import { parseReminders, parseUrl } from "./parse.js";

export const STARTER_TEMPLATES = [
  { name: "Daily", title: "Daily", description: "1. What I did yesterday\n2. What I'm doing today\n3. Blockers" },
  { name: "Demo", title: "Sprint demo", description: "Each team shows what was done in the sprint. Questions and feedback." },
  { name: "Retro", title: "Retrospective", description: "1. What went well\n2. What went wrong\n3. What we change next sprint" },
  { name: "Planning", title: "Sprint planning", description: "Sprint goal, tasks, estimates and owners." },
];

const tplName = (t) => t.name || t.title || "Template";

async function listTemplates(p) {
  return (await p.fs.query("templates", [])).sort((a, b) => tplName(a).localeCompare(tplName(b)));
}

async function templatesHome(p) {
  const list = await listTemplates(p);
  const rows = [];
  if (list.length)
    rows.push(stringSelect("menu:tpl:pick", list.map((t) => ({ label: tplName(t), value: t.id, description: t.title })), { placeholder: "Open a template" }));
  rows.push(bar(
    btn("New", "menu:tpl:new", { style: Style.SUCCESS }),
    list.length ? null : btn("Add starter templates", "menu:tpl:seed", { style: Style.PRIMARY }),
  ), bar(backBtn("menu:home")));
  const text = list.length
    ? list.map((t) => `**${tplName(t)}** — ${t.title || "no title"}${t.reminders?.length ? ` · ${t.reminders.join(", ")} min` : ""}`).join("\n")
    : "No templates yet. Starter templates: Daily, Demo, Retro, Planning.";
  return screen("🧩 Templates", `${text}\n\nA template fills in a new meeting: title, description, link, reminders and participants.`, rows);
}

function templateModal(t) {
  return modal(t?.id ? `menu:tpl:form:${t.id}` : "menu:tpl:form", t?.id ? `Edit · ${tplName(t)}` : "New template", [
    textInput("name", "Template name", { required: true, value: t?.name, placeholder: "Daily", max: 60 }),
    textInput("title", "Meeting title", { value: t?.title, placeholder: "General Meeting", max: 100 }),
    textInput("description", "Description / agenda", { long: true, value: t?.description, max: 1000 }),
    textInput("zoom", "Default Zoom link (optional)", { value: t?.zoomUrl, placeholder: "https://zoom.us/j/…", max: 300 }),
    textInput("reminders", "Reminders, minutes before", { value: (t?.reminders ?? []).join(", "), placeholder: "30, 5 (empty: the default)", max: 40 }),
  ]);
}

function templateScreen(t, notes = "") {
  return screen(`🧩 ${tplName(t)}`, notes ? `⚠️ ${notes}` : "Default participants are saved as soon as you pick them.", [
    roleSelect(`menu:tpl:roles:${t.id}`, t.roleIds, { placeholder: "Default participant roles" }),
    userSelect(`menu:tpl:users:${t.id}`, t.userIds, { placeholder: "Default participant people" }),
    bar(btn("Edit", `menu:tpl:edit:${t.id}`, { style: Style.PRIMARY }), btn("Delete", `menu:tpl:del:${t.id}`, { style: Style.DANGER })),
    bar(backBtn("menu:tpl")),
  ], {
    fields: [
      { name: "Meeting title", value: t.title || "—", inline: true },
      { name: "Reminders", value: t.reminders?.length ? `${t.reminders.join(", ")} min` : "default", inline: true },
      { name: "Zoom", value: t.zoomUrl || "—" },
      { name: "Participants", value: mentionList(t.roleIds, t.userIds) || "—" },
      { name: "Description", value: t.description || "—" },
    ],
  });
}

const missing = () => screen("Template not found", "It was deleted.", [bar(btn("🧩 Templates", "menu:tpl"))]);

export async function templatesSection(p, action, args) {
  const id = args[0] || p.values[0];
  switch (action) {
    case "": return templatesHome(p);
    case "seed": {
      if (!(await listTemplates(p)).length)
        for (const t of STARTER_TEMPLATES)
          await p.fs.set(`templates/${t.name.toLowerCase()}`, { ...t, zoomUrl: null, reminders: null, roleIds: [], userIds: [], updatedAt: p.now.toISOString() });
      return templatesHome(p);
    }
    case "new": return templateModal(null);
    case "form": return saveTemplate(p, args[0]);
  }
  const t = id ? await p.fs.get(`templates/${id}`) : null;
  if (!t) return missing();
  switch (action) {
    case "pick": case "view": return templateScreen(t);
    case "edit": return templateModal(t);
    case "roles": case "users": {
      const field = action === "roles" ? "roleIds" : "userIds";
      await p.fs.update(`templates/${t.id}`, { [field]: p.values });
      return templateScreen({ ...t, [field]: p.values });
    }
    case "del":
      return screen(`🧩 Delete ${tplName(t)}?`, "Meetings created from it stay as they are.", [bar(
        btn("Yes, delete", `menu:tpl:delok:${t.id}`, { style: Style.DANGER }), backBtn(`menu:tpl:view:${t.id}`),
      )]);
    case "delok":
      await p.fs.delete(`templates/${t.id}`);
      return doneScreen("✅ Template deleted", `**${tplName(t)}** is deleted.`, [btn("🧩 Templates", "menu:tpl", { style: Style.PRIMARY })]);
  }
  return templatesHome(p);
}

async function saveTemplate(p, id) {
  const f = p.form, errors = [];
  const zoomUrl = f.zoom ? parseUrl(f.zoom) : null;
  if (f.zoom && !zoomUrl) errors.push("The Zoom link must start with https:// and was not saved.");
  let reminders = parseReminders(f.reminders);
  if (reminders === undefined) { errors.push("Reminders must be minutes separated by commas, for example 30, 5. The default is used."); reminders = null; }
  const data = {
    name: f.name || "Template", title: f.title || null, description: f.description || null,
    zoomUrl, reminders, updatedAt: p.now.toISOString(),
  };
  let t;
  if (id) {
    const prev = await p.fs.get(`templates/${id}`);
    if (!prev) return missing();
    t = await p.fs.update(`templates/${id}`, data);
  } else {
    t = await p.fs.add("templates", { ...data, roleIds: [], userIds: [] });
  }
  return templateScreen(t, errorList(errors));
}
