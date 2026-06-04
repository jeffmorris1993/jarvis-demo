# J.A.R.V.I.S · Inbox Agent Control Room

A voice-first, single-screen HUD that triages your Gmail inbox through a multi-agent
"Inbox Swarm". Hold the mic, speak a command, and watch Jarvis Core morph into the
**Inbox Agent**: it transcribes (Deepgram), dispatches an n8n workflow, streams live
telemetry + results over Supabase Realtime, and reads you a spoken summary (ElevenLabs).

The internal sub-agents (`router`, `classify`, `prioritize`, `summarize`, `draft`,
`safety`, `execute`) are deliberately **never** shown as cards — they only appear as
Telemetry events. The user sees one macro-agent: **Inbox**.

---

## 1. Architecture

```
  ┌──────────────┐   hold-to-talk    ┌─────────────────────────────┐
  │   Browser    │  audio (webm)     │  Next.js (App Router, Vercel)│
  │  ControlRoom │ ────────────────▶ │  /api/voice/transcribe ──────┼──▶ Deepgram STT
  │   (HUD)      │ ◀──── transcript  │                              │
  │              │   transcript      │  /api/inbox/start            │
  │              │ ────────────────▶ │    1. insert job (queued)    │──▶ Supabase (service role)
  │              │ ◀──── job_id      │    2. POST n8n webhook       │──▶ n8n Inbox Swarm
  │              │                   │                              │
  │  Supabase    │ ◀═════════════════╪══ Realtime (telemetry,       │
  │  Realtime    │   live stream     │      artifacts, job.status)  │
  │              │   spoken summary  │  /api/voice/speak ───────────┼──▶ ElevenLabs TTS (mp3)
  └──────────────┘ ◀──── mp3 stream  └─────────────────────────────┘

  n8n "Inbox Swarm":  webhook → set running → router → Gmail(24h) → classify →
    prioritize(rules) → summarize → [draft_reply branch: pick thread → draft →
    safety → create Gmail draft] → write artifacts → set done.  Writes telemetry
    + artifacts to Supabase after each step; the browser streams them in real time.
```

**Why this split:** the browser only ever holds the Supabase **anon** key (read-only
via RLS). All writes go through the **service-role** key, which lives only in server
route handlers and in n8n credentials. The browser never gets a write path.

---

## 2. File tree

```
app/
  layout.tsx                  next/font wiring + metadata
  page.tsx                    renders <ControlRoom/>
  globals.css                 HUD theme tokens + single-screen layout
  components/
    ControlRoom.tsx           the whole HUD: PTT mic, realtime, orb, overlay
    ParticleOrb.tsx           canvas particle cloud (orb states)
    CoreRings.tsx             SVG progress dial + rotating rings
    icons.tsx                 inline SVG icon set + arc-reactor mark
  api/
    voice/transcribe/route.ts Deepgram STT  (POST raw audio → {transcript})
    voice/speak/route.ts      ElevenLabs TTS (POST {text} → mp3 stream)
    inbox/start/route.ts      create job + fire n8n webhook → {job_id}
lib/
  types.ts                    Job / Telemetry / Artifact + content shapes
  supabaseClient.ts           browser anon client (Realtime)
  supabaseAdmin.ts            server service-role client (server-only)
supabase/
  migrations/0001_inbox_swarm.sql   schema + indexes + RLS + realtime
n8n/
  inbox-swarm.workflow.json   importable Inbox Swarm workflow
.env.example                  all required env vars
```

---

## 3. Environment variables

Copy `.env.example` → `.env.local` and fill in:

| Var | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | client + server | project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | client | read-only via RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | bypasses RLS — never expose |
| `N8N_INBOX_WEBHOOK_URL` | server | production webhook of the Inbox Swarm |
| `DEEPGRAM_API_KEY` | server | STT |
| `ELEVENLABS_API_KEY` | server | TTS |
| `ELEVENLABS_VOICE_ID` | server | the voice to speak with |

---

## 4. Supabase setup

1. Create a project at supabase.com. Grab the URL + anon key + service-role key
   from **Project Settings → API**.
2. Open **SQL Editor**, paste the contents of
   [`supabase/migrations/0001_inbox_swarm.sql`](supabase/migrations/0001_inbox_swarm.sql),
   and run it. This creates `jobs` / `telemetry` / `artifacts`, the indexes, the
   read-only RLS policies, and adds the tables to the `supabase_realtime` publication.

**RLS choice (explained):** RLS is enabled on all three tables. The `anon`/
`authenticated` roles get a `SELECT … USING (true)` policy (read-only) so the browser
can subscribe to Realtime and hydrate state. There is **no** insert/update policy —
every write happens with the service-role key (server routes + n8n), which bypasses
RLS. This is the simplest configuration that keeps writes off the client while still
allowing the live stream. (For a real multi-tenant app you'd scope the read policy to
`tenant_id` via a JWT claim instead of `true`.)

---

## 5. Deepgram (STT)

1. Sign up at deepgram.com → **API Keys** → create a key → set `DEEPGRAM_API_KEY`.
2. The route forwards the raw recorded bytes to
   `https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true`
   with `Authorization: Token <key>` and the browser's `Content-Type` (usually
   `audio/webm`). It returns `{ transcript, confidence }`.

---

## 6. ElevenLabs (TTS)

1. Sign up at elevenlabs.io → **Profile → API key** → set `ELEVENLABS_API_KEY`.
2. Pick a voice (**Voices** page → copy the Voice ID) → set `ELEVENLABS_VOICE_ID`.
3. The route POSTs `{ text }` to
   `https://api.elevenlabs.io/v1/text-to-speech/<voice>/stream` (model
   `eleven_turbo_v2_5`) and proxies the `audio/mpeg` stream back so playback starts
   as bytes arrive.

---

## 7. Gmail / Google Cloud (for n8n)

1. **Google Cloud Console** → create a project → **APIs & Services → Library** →
   enable the **Gmail API**.
2. **OAuth consent screen** → External → add your Google account as a **Test user**.
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   Add the redirect URL n8n shows you (e.g.
   `https://<tenant>.app.n8n.cloud/rest/oauth2-credential/callback`).
4. Scopes needed:
   - `https://www.googleapis.com/auth/gmail.readonly` (list/read)
   - `https://www.googleapis.com/auth/gmail.compose` (create drafts)
   - `https://www.googleapis.com/auth/gmail.labels` (optional, labeling)
5. In n8n → **Credentials → Gmail OAuth2** → paste the client ID/secret → connect.

> The Executor node only **creates drafts** — it never sends. No `gmail.send` scope.

---

## 8. n8n "Inbox Swarm"

Import [`n8n/inbox-swarm.workflow.json`](n8n/inbox-swarm.workflow.json) into n8n Cloud
(**Workflows → Import from File**). Then:

1. **Find-and-replace** `https://YOUR-PROJECT.supabase.co` with your project URL in
   the HTTP Request nodes (Supabase writes).
2. Create a Supabase auth header for the PostgREST calls. PostgREST needs both
   `apikey` and `Authorization`, so on each Supabase HTTP node add headers
   `apikey: <service_role_key>` and `Authorization: Bearer <service_role_key>`
   (or store them as a reusable Header Auth credential).
3. Create a **Header Auth** credential for the LLM:
   `Authorization: Bearer <OPENAI_API_KEY>` (the LLM nodes call OpenAI chat
   completions with `response_format: json_object`; swap the URL/model for any
   provider you prefer).
4. Attach your **Gmail OAuth2** credential to both Gmail nodes.
5. Set the `N8N_INBOX_WEBHOOK_URL` env in the Next app to this workflow's **production**
   webhook URL, then **Activate** the workflow.

### Node / step list

| # | Node | Internal agent | Does |
| - | ---- | -------------- | ---- |
| — | Webhook | — | receives `{ job_id, tenant_id, transcript }` |
| 1 | Set Job Running | — | PATCH `jobs.status = running` |
| 2 | Router | `router` | detect `prioritize_inbox` vs `draft_reply` (+ target_hint) |
| 3 | Gmail: last 24h | — | list ≤50 messages from the last day |
| — | Normalize | — | compact `{from,subject,when,snippet,threadId,messageId}` |
| 4 | Classify | `classify` | per-email tag + urgency 0-100 |
| 5 | Prioritize | `prioritize` | deterministic rules → top 5-10, priority high/med/low |
| 6 | Summarize | `summarize` | 2-line summary + next_step |
| 10a | Artifact: top_emails | — | write `top_emails` artifact |
| — | Branch | — | if intent = `draft_reply` |
| 7 | Pick thread | — | best matching thread via target_hint |
| 8 | Draft reply | `draft` | strict-JSON `{to,subject,body}` |
| 9 | Safety check | `safety` | `{flagged,reason}` tone/leak review |
| — | Create Gmail draft | `execute` | creates a draft on the thread (never sends) |
| 10b | Artifact: draft_reply | — | write `draft_reply` artifact |
| — | Spoken summary | — | 1-2 sentence summary for TTS |
| 10c | Artifact: spoken_summary | — | write `spoken_summary` artifact |
| 11 | Set Job Done | — | PATCH `jobs.status = done`, store intent |

> Telemetry: the import ships one telemetry write (`TLM · router start`) as a template.
> Duplicate that HTTP node after each step (changing `step`/`message`) to get a full
> live trace — every insert streams straight to the HUD Telemetry panel.

### Test with curl

```bash
# 1) create a job + fire the workflow through the Next route:
curl -s -X POST http://localhost:3000/api/inbox/start \
  -H 'Content-Type: application/json' \
  -d '{"transcript":"What needs my attention in my inbox today?"}'
# → {"job_id":"…"}

# 2) or hit the n8n webhook directly:
curl -s -X POST "$N8N_INBOX_WEBHOOK_URL" \
  -H 'Content-Type: application/json' \
  -d '{"job_id":"<uuid>","tenant_id":"demo","transcript":"draft a reply to Sarah about the budget"}'
```

---

## 9. Run locally

```bash
npm install            # if the dep tree complains, add --legacy-peer-deps
cp .env.example .env.local   # fill in values
npm run dev            # http://localhost:3000
```

If the mic is blocked (no HTTPS / denied permission), the Audio I/O panel automatically
shows a **text input fallback** so you can still type a command and drive the run.

### Deploy to Vercel

```bash
npm i -g vercel
vercel            # link the project
vercel env add NEXT_PUBLIC_SUPABASE_URL   # …and every var from §3
vercel deploy --prod
```

Set all the env vars from §3 in the Vercel project. The mic requires HTTPS, which
Vercel provides by default.

---

## 10. Artifact content shapes

```ts
top_emails:     { emails: TopEmail[] }
TopEmail        { from, subject, when, priority:'high'|'med'|'low', tag,
                  summary, next_step?, threadId?, messageId? }
draft_reply:    { to, subject, body, flagged?, threadId?, gmailUrl? }
spoken_summary: { text }
```

The HUD tolerates either `{emails:[…]}` or a bare array for `top_emails`, and either a
single draft object or `{drafts:[…]}` for `draft_reply`.
# jarvis-demo
