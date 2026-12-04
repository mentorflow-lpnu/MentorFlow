// Participants typed as text: "@developers, Olena, <@123>" → role and user IDs.
// Names are matched against the server's roles and members; anything not found or ambiguous
// is returned so the mentor sees it before saving.

const norm = (s) => String(s ?? "").trim().replace(/^@/, "").toLowerCase();

function memberNames(m) {
  const u = m.user ?? {};
  return [m.nick, u.global_name, u.username].filter(Boolean).map(norm);
}

export function splitParticipants(text) {
  return String(text ?? "")
    .split(/[,;\n]+/)
    .flatMap((part) => {
      const s = part.trim();
      // several raw mentions in one chunk: "<@&1> <@2>"
      const mentions = s.match(/<@[&!]?\d+>/g);
      return mentions && mentions.join("").length === s.replace(/\s+/g, "").length ? mentions : [s];
    })
    .filter(Boolean);
}

export function resolveParticipants(text, roles = [], members = []) {
  const roleIds = [], userIds = [], notFound = [], ambiguous = [];
  const add = (list, id) => { if (!list.includes(id)) list.push(id); };

  for (const token of splitParticipants(text)) {
    let m;
    if ((m = /^<@&(\d+)>$/.exec(token))) { add(roleIds, m[1]); continue; }
    if ((m = /^<@!?(\d+)>$/.exec(token))) { add(userIds, m[1]); continue; }
    const name = norm(token);
    if (!name) continue;
    if (name === "everyone" || name === "here") { notFound.push(token); continue; }

    const roleHits = roles.filter((r) => norm(r.name) === name && r.name !== "@everyone");
    if (roleHits.length === 1) { add(roleIds, roleHits[0].id); continue; }
    if (roleHits.length > 1) { ambiguous.push(token); continue; }

    let hits = members.filter((mb) => memberNames(mb).includes(name));
    if (!hits.length) hits = members.filter((mb) => memberNames(mb).some((n) => n.startsWith(name)));
    if (hits.length === 1) add(userIds, hits[0].user.id);
    else if (hits.length > 1) ambiguous.push(token);
    else notFound.push(token);
  }
  return { roleIds, userIds, notFound, ambiguous };
}

export function problemsText({ notFound = [], ambiguous = [] }) {
  const lines = [];
  if (notFound.length) lines.push(`Not found: ${notFound.join(", ")}`);
  if (ambiguous.length) lines.push(`Several matches, pick from the list instead: ${ambiguous.join(", ")}`);
  return lines.join("\n");
}

export const union = (...lists) => [...new Set(lists.flat().filter(Boolean))];
