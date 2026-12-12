// n8n's this.helpers.httpRequest on top of fetch, as much as the shared clients use it.
// Lets scripts run the service code outside n8n.
export async function http({ method = "GET", url, body, headers = {}, json, returnFullResponse }) {
  const isForm = typeof body === "string";
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) });
  const text = await res.text();
  let parsed = text;
  if (json && text) try { parsed = JSON.parse(text); } catch {}
  return returnFullResponse ? { statusCode: res.status, body: parsed, headers: Object.fromEntries(res.headers) } : parsed;
}

// Loads the env file (default .env) or exits with a hint.
export async function loadEnv(args = process.argv.slice(2)) {
  const { existsSync } = await import("node:fs");
  const i = args.indexOf("--env");
  const envFile = i >= 0 ? args[i + 1] : ".env";
  if (!existsSync(envFile)) {
    console.error(`${envFile} not found: copy .env.example to .env and run npm run env:firebase -- <key.json>`);
    process.exit(1);
  }
  process.loadEnvFile(envFile);
}
