export type JobStatus = "queued" | "running" | "done" | "failed";

export type Job = {
  id: string;
  tenant_id: string;
  macro_agent: string;
  transcript: string | null;
  intent: string | null;
  status: JobStatus;
  created_at: string;
};

export type TelemetryLevel = "info" | "success" | "review" | "error" | "system";

export type Telemetry = {
  id: string;
  job_id: string;
  ts: string;
  step: string; // internal agent name: router/classify/prioritize/summarize/draft/safety/execute
  message: string;
  data: Record<string, unknown> | null;
};

export type ArtifactType = "top_emails" | "draft_reply" | "spoken_summary";

export type Artifact = {
  id: string;
  job_id: string;
  type: ArtifactType;
  content: unknown;
  created_at: string;
};

/* artifact content shapes written by the n8n Inbox Swarm */
export type TopEmail = {
  from: string;
  subject: string;
  when: string;
  priority: "high" | "med" | "low";
  tag: string;
  summary: string;
  next_step?: string;
  threadId?: string;
  messageId?: string;
};

export type DraftReply = {
  to: string;
  subject: string;
  body: string;
  flagged?: boolean;
  threadId?: string;
  gmailUrl?: string;
};

export type SpokenSummary = { text: string };
