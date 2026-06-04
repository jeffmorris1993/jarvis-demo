import { NextResponse, after } from "next/server";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Kicks off an Inbox Swarm run:
 *   1. insert a `jobs` row (status=queued) via the service-role client
 *   2. return { job_id } immediately so the client subscribes to Realtime now
 *   3. fire the n8n webhook in the background via after() — the client never
 *      waits on n8n. Mid-run failures surface via the Error Workflow + the
 *      client watchdog; a dispatch failure here flips the job to `failed`,
 *      which the client picks up over Realtime.
 */
export async function POST(request: Request) {
  let transcript = "";
  let tenantId = "demo";
  try {
    const body = await request.json();
    transcript = typeof body?.transcript === "string" ? body.transcript.trim() : "";
    if (typeof body?.tenant_id === "string" && body.tenant_id.trim()) {
      tenantId = body.tenant_id.trim();
    }
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  if (!transcript) {
    return NextResponse.json({ error: "missing transcript" }, { status: 400 });
  }

  const webhook = process.env.N8N_INBOX_WEBHOOK_URL;
  if (!webhook) {
    return NextResponse.json(
      { error: "N8N_INBOX_WEBHOOK_URL not configured" },
      { status: 500 },
    );
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }

  const { data: job, error } = await supabase
    .from("jobs")
    .insert({
      tenant_id: tenantId,
      macro_agent: "inbox",
      transcript,
      status: "queued",
    })
    .select("id")
    .single();

  if (error || !job) {
    return NextResponse.json(
      { error: "failed to create job", detail: error?.message },
      { status: 500 },
    );
  }

  const jobId = job.id as string;

  // Fire the n8n webhook after the response is sent — the client gets job_id
  // immediately and starts streaming Realtime instead of blocking on n8n.
  after(async () => {
    try {
      const res = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId, tenant_id: tenantId, transcript }),
      });
      if (!res.ok) {
        await supabase.from("jobs").update({ status: "failed" }).eq("id", jobId);
      }
    } catch {
      await supabase.from("jobs").update({ status: "failed" }).eq("id", jobId);
    }
  });

  return NextResponse.json({ job_id: jobId });
}
