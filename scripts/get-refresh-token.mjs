// One-time helper: turns your Desktop OAuth client (GOOGLE_CLIENT_ID +
// GOOGLE_CLIENT_SECRET) into a long-lived GOOGLE_REFRESH_TOKEN for Gmail.
//
//   1. Put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.local
//   2. node scripts/get-refresh-token.mjs
//   3. Approve in the browser tab that opens
//   4. Paste the printed refresh token into .env.local as GOOGLE_REFRESH_TOKEN
//
// Uses the loopback flow — Desktop clients accept any http://localhost port, so
// no redirect URI needs to be registered.

import http from "node:http";
import { exec } from "node:child_process";
import { readFileSync } from "node:fs";

const SCOPE = "https://www.googleapis.com/auth/gmail.modify";

function fromEnvLocal(key) {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync(new URL("../.env.local", import.meta.url), "utf8")
      .split("\n")
      .find((l) => l.trim().startsWith(`${key}=`));
    if (line) return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  } catch {}
  return "";
}

const clientId = fromEnvLocal("GOOGLE_CLIENT_ID");
const clientSecret = fromEnvLocal("GOOGLE_CLIENT_SECRET");

if (!clientId || !clientSecret) {
  console.error(
    "Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.\n" +
      "Add them to .env.local (from your Desktop OAuth client) and re-run.",
  );
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost`);
  const code = url.searchParams.get("code");
  if (!code) {
    res.writeHead(400).end("No code in callback.");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html" }).end(
    "<h2>JARVIS connected to Gmail.</h2><p>You can close this tab and return to the terminal.</p>",
  );

  const redirectUri = `http://localhost:${server.address().port}`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const json = await tokenRes.json();
  server.close();

  if (!tokenRes.ok || !json.refresh_token) {
    console.error("\nToken exchange failed:", JSON.stringify(json, null, 2));
    if (!json.refresh_token && json.access_token) {
      console.error(
        "\nGot an access token but no refresh token. Revoke prior access at\n" +
          "https://myaccount.google.com/permissions and re-run (the script forces prompt=consent).",
      );
    }
    process.exit(1);
  }

  console.log("\n✅ Success! Add this line to .env.local:\n");
  console.log(`GOOGLE_REFRESH_TOKEN=${json.refresh_token}\n`);
  process.exit(0);
});

server.listen(0, () => {
  const port = server.address().port;
  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: `http://localhost:${port}`,
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "consent",
    });
  console.log("\nOpening your browser to authorize Gmail access…");
  console.log("If it doesn't open, paste this URL manually:\n\n" + authUrl + "\n");
  exec(`open "${authUrl}"`);
});
