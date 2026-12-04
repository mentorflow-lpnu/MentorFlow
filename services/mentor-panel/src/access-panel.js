// Access: people who may open the panel besides the mentor role. One `access/<userId>` document per person.
import { backBtn, bar, screen, stringSelect, userSelect } from "./ui.js";

function memberName(p, id) {
  const r = p.resolved ?? {};
  const u = r.users?.[id] ?? {};
  return r.members?.[id]?.nick || u.global_name || u.username || id;
}

async function accessScreen(p, notes = "") {
  const list = (await p.fs.query("access", [])).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const mentor = p.env.MENTOR_ROLE_ID ? `<@&${p.env.MENTOR_ROLE_ID}>` : "the mentor role (MENTOR_ROLE_ID is not set)";
  const rows = [userSelect("menu:acc:add", [], { placeholder: "Add people", min: 1, max: 10 })];
  if (list.length)
    rows.push(stringSelect("menu:acc:del", list.map((a) => ({ label: a.name || a.id, value: a.id, description: `added ${String(a.addedAt ?? "").slice(0, 10)}` })),
      { placeholder: "Remove access", min: 1, max: Math.min(list.length, 25) }));
  rows.push(bar(backBtn("menu:home")));
  return screen("🔑 Access", [
    notes,
    `Always allowed: ${mentor} and server administrators.`,
    "",
    list.length ? `**Also allowed (${list.length}):**\n${list.map((a) => `<@${a.id}>`).join("\n")}` : "Nobody else has access yet.",
  ].filter((l) => l !== undefined).join("\n").trim(), rows);
}

export async function accessSection(p, action) {
  if (action === "add") {
    const added = [];
    for (const id of p.values) {
      if (p.resolved?.users?.[id]?.bot) continue;
      await p.fs.set(`access/${id}`, { userId: id, name: memberName(p, id), addedBy: p.user.id, addedAt: p.now.toISOString() });
      await p.log("access_granted", { userId: id });
      added.push(`<@${id}>`);
    }
    return accessScreen(p, added.length ? `✅ Added: ${added.join(", ")}` : "");
  }
  if (action === "del") {
    for (const id of p.values) {
      await p.fs.delete(`access/${id}`);
      await p.log("access_revoked", { userId: id });
    }
    return accessScreen(p, `✅ Removed: ${p.values.map((id) => `<@${id}>`).join(", ")}`);
  }
  return accessScreen(p);
}
