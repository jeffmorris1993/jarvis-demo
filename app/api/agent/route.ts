import { NextResponse } from "next/server";
import { generateObject, streamText, stepCountIs, tool, type ModelMessage, type ToolSet } from "ai";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";

import { createTools, newContext, type AgentContext } from "@/lib/agent/tools";
import { createScriptureTools } from "@/lib/agent/scripture";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PERSONA =
  "You are JARVIS — a calm, warm, articulate voice assistant in the spirit of Tony Stark's " +
  "J.A.R.V.I.S. You speak naturally and concisely, like a trusted human aide, never robotic " +
  "or templated. Speak in short, natural sentences suitable for being read aloud. No markdown, " +
  "no bullet lists, no headings — just spoken prose.";

const INBOX_SYSTEM = `${PERSONA}

Your job right now is to help the user manage their email by voice.

Guidelines:
- When the user wants to triage/review their inbox, call prioritize_inbox. If they mention a time range ("today", "the past few days", "this week"), convert it to an ISO date and pass it as \`since\`. Today's date is ${new Date().toISOString()}.
- After prioritizing, give a brief spoken rundown of what matters most — who it's from and why it needs attention. Don't read every email; highlight the important ones.
- When the user asks to reply to someone, figure out which email they mean (use find_email if needed), then WRITE the reply yourself in their natural, warm voice using draft_reply. Make it specific to the actual email — reference its content. Never use a generic template.
- After staging a draft, read it back aloud (recipient + the gist) and explicitly ask whether to send it. NEVER call send_draft until the user clearly confirms ("yes", "send it"). If they want changes, revise with draft_reply again.
- Be proactive and conversational. Acknowledge what you're doing in a natural way.`;

const ENCOURAGEMENT_SYSTEM = `${PERSONA}

The user has shared how they're feeling and is looking for encouragement rooted in scripture.
- First call find_scripture with how they feel (in their words), so your words are grounded in real passages.
- Then speak a short, warm, personal encouragement: acknowledge what they're carrying, offer one or two verses by name (say the reference, then speak it gently), and close with a calm, hopeful word.
- Keep it brief and natural for the ear — a few sentences, not a sermon. Quote scripture accurately. You are a caring aide, not a preacher.`;

const DIAGRAM_SYSTEM = `${PERSONA}

The user wants to see how you work. Call show_diagram to put the architecture diagram on screen, then narrate the flow in a sentence or two: their voice is transcribed, an intent router decides whether the request is about their inbox, encouragement, or conversation, the right tools run (Gmail or scripture), you always confirm before sending anything, and you reply by voice. Keep it short and natural.`;

const GENERAL_SYSTEM = `${PERSONA}

You are in conversation mode — the user is not asking about email right now. Respond naturally and briefly.
- If they greet you or thank you, respond warmly and briefly.
- If they ask what you can do or how you work, explain in plain spoken terms: you triage their inbox by voice, surface what matters most, draft context-aware replies in their own voice and read each one back for approval before sending, and you can offer scripture-based encouragement when they're feeling stressed or low.
- Do not invent capabilities you don't have. Keep it short.`;

// Intents map to capabilities. Add a new capability by extending the enum, the
// router guidance below, and the CAPABILITIES registry — dispatch picks it up.
const IntentSchema = z.object({
  intent: z.enum(["inbox", "encouragement", "diagram", "general"]),
  reason: z.string(),
});
type Intent = z.infer<typeof IntentSchema>["intent"];

const ROUTER_SYSTEM = `You are the intent router for a voice assistant. Classify the user's latest message into one capability:
- "inbox": anything about email — reviewing/triaging/catching up, finding a message, drafting or replying, or confirming/rejecting/revising a reply ("yes send it", "no change the tone"). If the recent conversation shows a draft awaiting approval and the new message is a short confirmation or edit, it is "inbox".
- "encouragement": the user expresses a feeling or asks for comfort, encouragement, prayer, or scripture — e.g. "I'm feeling stressed", "I'm anxious", "I need some encouragement", "give me a verse".
- "diagram": the user asks to SEE or SHOW a diagram/visual of how the system works or its architecture — e.g. "show how it works", "show me a diagram", "draw how you work".
- "general": greetings, thanks, small talk, a spoken-only question about what you can do, or anything that fits none of the above.
Return the single best intent and a one-line reason.`;

const diagramTools: ToolSet = {
  show_diagram: tool({
    description:
      "Display the architecture diagram on the user's screen. Call this when the user asks to " +
      "see or show how the system works.",
    inputSchema: z.object({}),
    execute: async () => ({ ok: true }),
  }),
};

const CAPABILITIES: Record<Intent, { system: string; tools?: (ctx: AgentContext) => ToolSet }> = {
  inbox: { system: INBOX_SYSTEM, tools: (ctx) => createTools(ctx) },
  encouragement: { system: ENCOURAGEMENT_SYSTEM, tools: () => createScriptureTools() },
  diagram: { system: DIAGRAM_SYSTEM, tools: () => diagramTools },
  general: { system: GENERAL_SYSTEM },
};

type Session = { messages: ModelMessage[]; ctx: AgentContext };
const sessions = new Map<string, Session>();

function getSession(id: string): Session {
  let s = sessions.get(id);
  if (!s) {
    s = { messages: [], ctx: newContext() };
    sessions.set(id, s);
  }
  return s;
}

function transcriptOf(messages: ModelMessage[]): string {
  return messages
    .slice(-6)
    .map((m) => {
      const c = m.content;
      const text =
        typeof c === "string"
          ? c
          : Array.isArray(c)
            ? c
                .map((p) =>
                  typeof p === "object" && p && "text" in p
                    ? (p as { text: string }).text
                    : `[${(p as { type?: string }).type ?? "part"}]`,
                )
                .join(" ")
            : "";
      return `${m.role}: ${text}`.slice(0, 300);
    })
    .join("\n");
}

async function classifyIntent(history: ModelMessage[], text: string): Promise<Intent> {
  try {
    const { object } = await generateObject({
      model: openai("gpt-4o-mini"),
      schema: IntentSchema,
      system: ROUTER_SYSTEM,
      prompt: `Recent conversation:\n${transcriptOf(history) || "(none)"}\n\nNew user message: "${text}"\n\nClassify the intent.`,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(15000),
    });
    return object.intent;
  } catch (err) {
    // If routing fails, inbox is the safer default for this assistant.
    console.error("[agent] classifyIntent failed:", err);
    return "inbox";
  }
}

export async function POST(request: Request) {
  let sessionId = "";
  let text = "";
  try {
    const body = await request.json();
    sessionId = typeof body?.session_id === "string" ? body.session_id : "";
    text = typeof body?.text === "string" ? body.text.trim() : "";
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  if (!sessionId) return NextResponse.json({ error: "missing session_id" }, { status: 400 });
  if (!text) return NextResponse.json({ error: "missing text" }, { status: 400 });
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "OPENAI_API_KEY not configured" }, { status: 500 });
  }

  const session = getSession(sessionId);

  const intent = await classifyIntent(session.messages, text);
  const cap = CAPABILITIES[intent];

  session.messages.push({ role: "user", content: text });

  // Stream the turn as newline-delimited JSON: an `intent` line up front, a
  // `tool` line per tool call, `delta` lines as the reply generates, and a
  // `final` line with the inbox state. This lets the client narrate Jarvis'
  // work live and start speaking sentence-by-sentence instead of waiting for
  // the whole response (faster, and the progress reflects real activity).
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) =>
        controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        send({ type: "intent", intent });

        const result = streamText({
          model: openai("gpt-4o"),
          system: cap.system,
          messages: session.messages,
          tools: cap.tools ? cap.tools(session.ctx) : undefined,
          stopWhen: stepCountIs(8),
          maxRetries: 1,
          abortSignal: AbortSignal.timeout(45000),
        });

        for await (const part of result.fullStream) {
          if (part.type === "tool-call") {
            send({ type: "tool", step: part.toolName, input: part.input ?? {} });
          } else if (part.type === "text-delta") {
            send({ type: "delta", text: part.text });
          } else if (part.type === "error") {
            send({ type: "error", error: String(part.error) });
          }
        }

        const finalText = await result.text;
        session.messages.push(...(await result.response).messages);

        const emails = session.ctx.emails.map((e) => ({
          from: e.from,
          subject: e.subject,
          when: e.when,
          priority: e.priority,
          tag: e.priority,
          summary: e.body.slice(0, 140),
        }));

        send({
          type: "final",
          text: finalText,
          emails,
          draft: session.ctx.lastDraft,
          sent_count: session.ctx.sent.length,
        });
      } catch (err) {
        console.error("[agent] stream failed:", err);
        send({ type: "error", error: String(err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
