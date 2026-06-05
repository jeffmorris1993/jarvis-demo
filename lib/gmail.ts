// Minimal Gmail client over the REST API. Single-user/personal flow: a
// long-lived refresh token (obtained once via the OAuth consent screen) is
// exchanged for short-lived access tokens. No per-request OAuth, no token
// store — fine because JARVIS acts as one person, not a multi-tenant app.

export type GmailEmail = {
  id: string;
  from: string; // "Display Name <addr@x>"
  email: string; // bare address
  subject: string;
  when: string; // ISO
  body: string; // snippet — enough for ranking + read-back
  threadId: string;
  messageId: string; // RFC822 Message-ID header, for threading replies
};

export function gmailConfigured(): boolean {
  return !!(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN
  );
}

let cached: { token: string; exp: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 30_000) return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
  });
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(`gmail token: ${json.error_description ?? res.status}`);
  }
  cached = {
    token: json.access_token,
    exp: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  return cached.token;
}

async function api(path: string, init?: RequestInit) {
  const token = await getAccessToken();
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!res.ok) {
    throw new Error(`gmail ${path}: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

function header(headers: { name: string; value: string }[], name: string): string {
  return headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function parseAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim();
}

export async function listRecent({ since }: { since?: string } = {}): Promise<GmailEmail[]> {
  let q = "in:inbox";
  const cutoff = since ? Date.parse(since) : NaN;
  if (!Number.isNaN(cutoff)) q += ` after:${Math.floor(cutoff / 1000)}`;

  const list = (await api(
    `/messages?maxResults=20&q=${encodeURIComponent(q)}`,
  )) as { messages?: { id: string }[] };
  const ids = list.messages ?? [];

  const detailHeaders =
    "metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID";
  const messages = await Promise.all(
    ids.map((m) =>
      api(`/messages/${m.id}?format=metadata&${detailHeaders}`) as Promise<{
        id: string;
        threadId: string;
        snippet: string;
        internalDate: string;
        payload: { headers: { name: string; value: string }[] };
      }>,
    ),
  );

  return messages.map((msg) => {
    const h = msg.payload.headers;
    const from = header(h, "From");
    return {
      id: msg.id,
      from,
      email: parseAddress(from),
      subject: header(h, "Subject"),
      when: new Date(Number(msg.internalDate)).toISOString(),
      body: msg.snippet ?? "",
      threadId: msg.threadId,
      messageId: header(h, "Message-ID"),
    };
  });
}

export async function sendReply(reply: {
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  messageId?: string;
}): Promise<{ id: string }> {
  const lines = [
    `To: ${reply.to}`,
    `Subject: ${reply.subject}`,
    'Content-Type: text/plain; charset="UTF-8"',
  ];
  if (reply.messageId) {
    lines.push(`In-Reply-To: ${reply.messageId}`, `References: ${reply.messageId}`);
  }
  const raw = Buffer.from(`${lines.join("\r\n")}\r\n\r\n${reply.body}`).toString("base64url");
  return api("/messages/send", {
    method: "POST",
    body: JSON.stringify(reply.threadId ? { raw, threadId: reply.threadId } : { raw }),
  }) as Promise<{ id: string }>;
}
