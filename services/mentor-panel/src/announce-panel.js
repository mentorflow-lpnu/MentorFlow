// Announcement: channel → whom to mention → text → preview → Send. Saved to `announcements`.
// @everyone / @here need one more confirmation.
import { backBtn, bar, btn, channelSelect, doneScreen, mentionList, modal, roleSelect, screen, Style, textInput, userSelect } from "./ui.js";

const MAX_TEXT = 1800;

export function announcementMessage(a) {
  const mentions = [a.everyone ? `@${a.everyone}` : "", mentionList(a.roleIds, a.userIds)].filter(Boolean).join(" ");
  return {
    content: [mentions, a.text].filter(Boolean).join("\n").slice(0, 2000),
    allowed_mentions: { parse: a.everyone ? ["everyone"] : [], roles: a.roleIds ?? [], users: a.userIds ?? [] },
  };
}

const newAnnouncement = (settings) =>
  ({ kind: "announcement", channelId: settings.channels.general || null, roleIds: [], userIds: [], everyone: "", text: "" });

async function announcementDraft(p) {
  const d = await p.getDraft();
  return d?.kind === "announcement" ? d : newAnnouncement(p.settings);
}

function composeScreen(a) {
  const ready = !!(a.channelId && a.text);
  const whom = [a.everyone ? `@${a.everyone}` : "", mentionList(a.roleIds, a.userIds)].filter(Boolean).join(" ");
  return screen("📣 Announcement", [
    `**Channel:** ${a.channelId ? `<#${a.channelId}>` : "not chosen"}`,
    `**Mention:** ${whom || "nobody"}`,
    `**Text:** ${a.text ? `\n${a.text.slice(0, 1500)}` : "not written yet"}`,
  ].join("\n"), [
    channelSelect("menu:ann:chan", a.channelId, { placeholder: "Channel (General by default)" }),
    roleSelect("menu:ann:roles", a.roleIds, { placeholder: "Mention roles" }),
    userSelect("menu:ann:users", a.userIds, { placeholder: "Mention people" }),
    bar(
      btn(a.text ? "✏️ Edit text" : "✏️ Write text", "menu:ann:text", { style: Style.PRIMARY }),
      btn(a.everyone === "everyone" ? "✓ @everyone" : "@everyone", "menu:ann:all:everyone", { style: a.everyone === "everyone" ? Style.SUCCESS : Style.SECONDARY }),
      btn(a.everyone === "here" ? "✓ @here" : "@here", "menu:ann:all:here", { style: a.everyone === "here" ? Style.SUCCESS : Style.SECONDARY }),
    ),
    bar(btn("Preview ▶", "menu:ann:preview", { style: Style.SUCCESS, disabled: !ready }), backBtn("menu:home"), btn("Clear", "menu:ann:clear", { style: Style.DANGER })),
  ]);
}

function previewScreen(a) {
  const msg = announcementMessage(a);
  return screen("📣 Preview", `This goes to <#${a.channelId}>:\n\n${msg.content}`, [bar(
    btn("📨 Send", "menu:ann:send", { style: Style.SUCCESS }),
    btn("Edit", "menu:ann"),
  )], { footer: a.everyone ? `@${a.everyone} notifies everyone in the channel.` : undefined });
}

export async function announceSection(p, action, args) {
  const a = await announcementDraft(p);
  const save = async () => composeScreen(await p.saveDraft(a));
  switch (action) {
    case "": return composeScreen(a);
    case "chan": a.channelId = p.values[0] ?? null; return save();
    case "roles": a.roleIds = p.values; return save();
    case "users": a.userIds = p.values; return save();
    case "all": a.everyone = a.everyone === args[0] ? "" : args[0] === "here" ? "here" : "everyone"; return save();
    case "text":
      return modal("menu:ann:textform", "Announcement text", [
        textInput("text", "Text", { long: true, required: true, value: a.text, max: MAX_TEXT }),
      ]);
    case "textform": a.text = String(p.form.text ?? "").slice(0, MAX_TEXT); return save();
    case "clear": await p.clearDraft(); return composeScreen(newAnnouncement(p.settings));
    case "preview": return a.channelId && a.text ? previewScreen(a) : composeScreen(a);
    case "send":
      if (a.everyone)
        return screen(`📣 Notify @${a.everyone}?`, `Everyone ${a.everyone === "here" ? "online " : ""}in <#${a.channelId}> gets a notification.`, [bar(
          btn(`Yes, notify @${a.everyone}`, "menu:ann:sendok", { style: Style.DANGER }), backBtn("menu:ann:preview"),
        )]);
      return sendAnnouncement(p, a);
    case "sendok": return sendAnnouncement(p, a);
  }
  return composeScreen(a);
}

async function sendAnnouncement(p, a) {
  if (!a.channelId || !a.text) return composeScreen(a);
  const msg = await p.discord.postMessage(a.channelId, announcementMessage(a));
  const doc = {
    channelId: a.channelId, messageId: msg?.id ?? null, roleIds: a.roleIds ?? [], userIds: a.userIds ?? [],
    everyone: a.everyone || null, text: a.text, sentBy: p.user.id, sentAt: p.now.toISOString(),
  };
  const saved = await p.fs.add("announcements", doc);
  await p.log("announcement_sent", { announcementId: saved.id, channelId: a.channelId, roleIds: doc.roleIds, userCount: doc.userIds.length, everyone: doc.everyone });
  await p.clearDraft();
  return doneScreen("✅ Announcement sent", `Posted to <#${a.channelId}>.`, [btn("📣 New announcement", "menu:ann", { style: Style.PRIMARY })]);
}
