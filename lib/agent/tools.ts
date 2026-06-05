import { tool } from "ai";
import { z } from "zod";

import { MOCK_INBOX, type MockEmail } from "./mockInbox";
import { gmailConfigured, listRecent, sendReply, type GmailEmail } from "../gmail";

export type Priority = "high" | "med" | "low";

// Unified email shape across the mock and Gmail sources. threadId/messageId are
// only populated for real Gmail mail; mock mail leaves them undefined.
export type InboxEmail = MockEmail & { threadId?: string; messageId?: string };

export type PrioritizedEmail = InboxEmail & { priority: Priority };

export type StagedDraft = {
  emailId: string;
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  messageId?: string;
};

// Per-session mutable state. Held server-side so tools across turns can see
// the prioritized list and the draft awaiting approval.
export type AgentContext = {
  emails: PrioritizedEmail[];
  lastDraft: StagedDraft | null;
  sent: StagedDraft[];
};

export function newContext(): AgentContext {
  return { emails: [], lastDraft: null, sent: [] };
}

// Pull the inbox from Gmail when credentials are present, otherwise fall back
// to the canned mock so the demo always runs.
async function fetchInbox(since?: string): Promise<InboxEmail[]> {
  if (gmailConfigured()) {
    const mail: GmailEmail[] = await listRecent({ since });
    return mail;
  }
  const cutoff = since ? Date.parse(since) : NaN;
  return MOCK_INBOX.filter((e) =>
    Number.isNaN(cutoff) ? true : Date.parse(e.when) >= cutoff,
  );
}

// Deterministic mock priority: real humans with asks/deadlines rank highest,
// personal mail mid, automated receipts low.
function rankPriority(e: InboxEmail): Priority {
  const auto = /no-reply|noreply|receipts|billing|stripe|aws|notifications?@/i.test(e.email);
  if (auto) return "low";
  if (/deadline|sign-off|confirm|redline|friday|asap|urgent/i.test(e.subject + e.body))
    return "high";
  return "med";
}

const ORDER: Record<Priority, number> = { high: 0, med: 1, low: 2 };

export function createTools(ctx: AgentContext) {
  return {
    prioritize_inbox: tool({
      description:
        "Fetch and prioritize the user's inbox. Call this when the user wants to triage, " +
        "review, or catch up on email. Pass `since` as an ISO date when the user gives a " +
        "time range like 'today' or 'the past few days' (convert it yourself).",
      inputSchema: z.object({
        since: z
          .string()
          .optional()
          .describe("ISO date lower bound, e.g. 2026-06-01T00:00:00.000Z"),
      }),
      execute: async ({ since }) => {
        const list = (await fetchInbox(since))
          .map((e) => ({ ...e, priority: rankPriority(e) }))
          .sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);
        ctx.emails = list;
        return {
          count: list.length,
          emails: list.map((e) => ({
            id: e.id,
            from: e.from,
            subject: e.subject,
            when: e.when,
            priority: e.priority,
            snippet: e.body.slice(0, 140),
          })),
        };
      },
    }),

    find_email: tool({
      description:
        "Find a specific email by sender name or subject keyword. Use this to resolve who " +
        "the user means (e.g. 'the one from Bishop Jones') before drafting a reply.",
      inputSchema: z.object({
        query: z.string().describe("A person's name or subject keyword"),
      }),
      execute: async ({ query }) => {
        const q = query.toLowerCase();
        const pool: InboxEmail[] = ctx.emails.length ? ctx.emails : await fetchInbox();
        const matches = pool.filter((e) =>
          (e.from + " " + e.subject + " " + e.body).toLowerCase().includes(q),
        );
        return {
          matches: matches.map((e) => ({
            id: e.id,
            from: e.from,
            subject: e.subject,
            when: e.when,
            snippet: e.body.slice(0, 140),
          })),
        };
      },
    }),

    draft_reply: tool({
      description:
        "Stage a reply draft for one email. YOU write the subject and body in the user's " +
        "natural, warm voice — do not use templates. The recipient address is resolved " +
        "automatically from the email. After staging, read the draft back to the user and " +
        "ask for explicit confirmation before sending.",
      inputSchema: z.object({
        emailId: z.string().describe("The id of the email being replied to"),
        subject: z.string(),
        body: z.string(),
      }),
      execute: async ({ emailId, subject, body }) => {
        let src: InboxEmail | undefined = ctx.emails.find((e) => e.id === emailId);
        if (!src) {
          const pool = await fetchInbox();
          src = pool.find((e) => e.id === emailId);
        }
        if (!src) return { ok: false, error: "no email with that id" };
        ctx.lastDraft = {
          emailId,
          to: src.email,
          subject,
          body,
          threadId: src.threadId,
          messageId: src.messageId,
        };
        return { ok: true, to: src.email, subject, body };
      },
    }),

    send_draft: tool({
      description:
        "Send the draft that is currently staged. ONLY call this after the user has " +
        "explicitly confirmed they want it sent (e.g. 'yes', 'send it'). Never call it " +
        "preemptively.",
      inputSchema: z.object({}),
      execute: async () => {
        const draft = ctx.lastDraft;
        if (!draft) return { ok: false, error: "no draft staged" };
        if (gmailConfigured()) {
          try {
            await sendReply({
              to: draft.to,
              subject: draft.subject,
              body: draft.body,
              threadId: draft.threadId,
              messageId: draft.messageId,
            });
          } catch (err) {
            return { ok: false, error: `send failed: ${String(err)}` };
          }
        }
        ctx.sent.push(draft);
        ctx.lastDraft = null;
        return { ok: true, to: draft.to, subject: draft.subject };
      },
    }),
  };
}
