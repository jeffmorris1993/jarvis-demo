"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getSupabaseBrowser } from "@/lib/supabaseClient";
import type {
  Artifact,
  DraftReply,
  JobStatus,
  SpokenSummary,
  Telemetry,
  TelemetryLevel,
  TopEmail,
} from "@/lib/types";

import { CoreRings } from "./CoreRings";
import { Icon, ArcMark } from "./icons";
import { ParticleOrb, type OrbState } from "./ParticleOrb";

const INBOX_HSL: [number, number, number] = [188, 92, 62];

/* status -> orb visual + progress fraction */
const STATUS_ORB: Record<JobStatus | "idle", OrbState> = {
  idle: "idle",
  queued: "processing",
  running: "processing",
  done: "done",
  failed: "halted",
};
/* telemetry step -> dial fraction. mirrors the n8n stage telemetry writes so
   the progress reflects where the workflow actually is, not a fake timer. */
const STEP_PROGRESS: Record<string, number> = {
  router: 0.15,
  find: 0.5,
  gmail: 0.3,
  classify: 0.45,
  prioritize: 0.6,
  summarize: 0.75,
  top_emails: 0.85,
  draft: 0.9,
  safety: 0.94,
  execute: 0.97,
};

function levelOf(t: Telemetry): TelemetryLevel {
  const d = t.data as { level?: TelemetryLevel } | null;
  if (d?.level) return d.level;
  const m = t.message.toLowerCase();
  if (m.includes("fail") || m.includes("error")) return "error";
  if (m.includes("review") || m.includes("flag")) return "review";
  if (m.includes("done") || m.includes("complete")) return "success";
  return "info";
}

function fmtClock(d: Date) {
  return d.toLocaleTimeString("en-GB", { hour12: false });
}

type Tab = 0 | 1 | 2;

export function ControlRoom() {
  const [now, setNow] = useState<Date | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<JobStatus | "idle">("idle");
  const [events, setEvents] = useState<Telemetry[]>([]);
  const [topEmails, setTopEmails] = useState<TopEmail[]>([]);
  const [drafts, setDrafts] = useState<DraftReply[]>([]);
  const [spoken, setSpoken] = useState<string>("");

  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micAvailable, setMicAvailable] = useState(true);
  const [transcript, setTranscript] = useState("");
  const [textInput, setTextInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [overlayOpen, setOverlayOpen] = useState(false);
  const [tab, setTab] = useState<Tab>(0);
  const [displayProgress, setDisplayProgress] = useState(0);
  const [stageTarget, setStageTarget] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tlmEndRef = useRef<HTMLDivElement | null>(null);
  const spokenSaid = useRef<string>("");
  const errorSaid = useRef(false);

  /* clock */
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  /* mic capability probe */
  useEffect(() => {
    const ok =
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia &&
      typeof window !== "undefined" &&
      typeof window.MediaRecorder !== "undefined";
    setMicAvailable(ok);
  }, []);

  /* auto-scroll telemetry */
  useEffect(() => {
    tlmEndRef.current?.scrollIntoView({ block: "end" });
  }, [events]);

  const orbState: OrbState = listening
    ? "listening"
    : transcribing || status === "running" || status === "queued"
      ? "processing"
      : speaking
        ? "speaking"
        : STATUS_ORB[status];

  /* map each telemetry step onto a real completion fraction so the dial
     reflects how far the n8n workflow actually got. monotonic — never reverses. */
  useEffect(() => {
    const last = events[events.length - 1];
    if (!last) return;
    const t = STEP_PROGRESS[last.step];
    if (t != null) setStageTarget((s) => Math.max(s, t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.length]);

  /* animate the dial so it climbs steadily toward the current stage target
     instead of jumping. snaps to 1 on done, freezes on fail. */
  useEffect(() => {
    if (status === "idle") {
      setDisplayProgress(0);
      return;
    }
    if (status === "done") {
      setDisplayProgress(1);
      return;
    }
    if (status === "failed") return; // hold wherever the dial got to
    const id = setInterval(() => {
      setDisplayProgress((p) => {
        const floor = status === "running" ? 0.12 : 0.05;
        // lead slightly past the reached stage so the dial keeps drifting
        // forward between telemetry events, but never claims completion.
        const target = Math.min(Math.max(stageTarget, floor) + 0.06, 0.97);
        return p >= target ? p : p + (target - p) * 0.05;
      });
    }, 200);
    return () => clearInterval(id);
  }, [status, stageTarget]);

  const progress = displayProgress;

  /* ---------- Supabase Realtime subscription ---------- */
  useEffect(() => {
    if (!jobId) return;
    const sb = getSupabaseBrowser();
    if (!sb) {
      setError("Supabase not configured — realtime disabled.");
      return;
    }

    // hydrate anything already written before the channel attached
    (async () => {
      const [{ data: tel }, { data: arts }, { data: job }] = await Promise.all([
        sb.from("telemetry").select("*").eq("job_id", jobId).order("ts"),
        sb.from("artifacts").select("*").eq("job_id", jobId),
        sb.from("jobs").select("status").eq("id", jobId).single(),
      ]);
      if (tel) setEvents(tel as Telemetry[]);
      if (arts) (arts as Artifact[]).forEach(applyArtifact);
      if (job?.status) setStatus(job.status as JobStatus);
    })();

    const ch = sb
      .channel(`job-${jobId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "telemetry", filter: `job_id=eq.${jobId}` },
        (payload) => setEvents((prev) => [...prev, payload.new as Telemetry]),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "artifacts", filter: `job_id=eq.${jobId}` },
        (payload) => applyArtifact(payload.new as Artifact),
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "jobs", filter: `id=eq.${jobId}` },
        (payload) => setStatus((payload.new as { status: JobStatus }).status),
      )
      .subscribe();

    return () => {
      sb.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  const applyArtifact = useCallback((a: Artifact) => {
    if (a.type === "top_emails") {
      const c = a.content as { emails?: TopEmail[] } | TopEmail[];
      const list = Array.isArray(c) ? c : c.emails ?? [];
      setTopEmails(list);
      setOverlayOpen(true);
    } else if (a.type === "draft_reply") {
      const c = a.content as DraftReply | { drafts?: DraftReply[] };
      const list = Array.isArray((c as { drafts?: DraftReply[] }).drafts)
        ? (c as { drafts: DraftReply[] }).drafts
        : [c as DraftReply];
      setDrafts((prev) => [...prev, ...list]);
    } else if (a.type === "spoken_summary") {
      setSpoken((a.content as SpokenSummary).text ?? "");
    }
  }, []);

  /* speak the summary once, when the run completes */
  useEffect(() => {
    if (status !== "done" || !spoken || muted) return;
    if (spokenSaid.current === spoken) return;
    spokenSaid.current = spoken;
    void speak(spoken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, spoken, muted]);

  /* speak a short apology once, when the run fails */
  useEffect(() => {
    if (status !== "failed" || muted || errorSaid.current) return;
    errorSaid.current = true;
    void speak("Sorry, I ran into a problem and couldn't finish that request. Check the diagnostics panel.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, muted]);

  /* stall watchdog: fail the run if no telemetry arrives within the window */
  useEffect(() => {
    if (status !== "queued" && status !== "running") return;
    const id = setTimeout(() => {
      setStatus("failed");
      setError("Run stalled — no telemetry within 45s. Check the n8n workflow.");
    }, 45000);
    return () => clearTimeout(id);
  }, [status, events.length]);

  /* ---------- voice + dispatch ---------- */
  async function startRun(text: string) {
    const t = text.trim();
    if (!t) return;
    setError(null);
    setEvents([]);
    setTopEmails([]);
    setDrafts([]);
    setSpoken("");
    spokenSaid.current = "";
    errorSaid.current = false;
    setTranscript(t);
    setStatus("queued");
    setStageTarget(0);
    setDisplayProgress(0.08);
    if (!muted) void speak("On it. Scanning your inbox now.");
    try {
      const res = await fetch("/api/inbox/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: t }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "dispatch failed");
      setJobId(json.job_id);
    } catch (e) {
      setError(String(e));
      setStatus("failed");
    }
  }

  async function beginRecording() {
    if (!micAvailable) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
      rec.onstop = handleRecordingStop;
      recorderRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setMicAvailable(false);
      setError("Microphone unavailable — use text input.");
    }
  }

  function endRecording() {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    setListening(false);
  }

  async function handleRecordingStop() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const blob = new Blob(chunksRef.current, {
      type: recorderRef.current?.mimeType || "audio/webm",
    });
    if (!blob.size) return;
    setTranscribing(true);
    try {
      const res = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type },
        body: blob,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "transcription failed");
      const text: string = json.transcript ?? "";
      if (text) await startRun(text);
      else setError("No speech detected.");
    } catch (e) {
      setError(String(e));
    } finally {
      setTranscribing(false);
    }
  }

  async function speak(text: string) {
    try {
      setSpeaking(true);
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error("tts failed");
      const buf = await res.arrayBuffer();
      const url = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.src = url;
      audio.onended = () => {
        setSpeaking(false);
        URL.revokeObjectURL(url);
      };
      await audio.play();
    } catch {
      setSpeaking(false);
    }
  }

  function submitText(e: React.FormEvent) {
    e.preventDefault();
    const t = textInput.trim();
    if (!t) return;
    setTextInput("");
    void startRun(t);
  }

  const phase = useMemo(() => {
    if (listening) return "Listening…";
    if (transcribing) return "Transcribing…";
    if (status === "queued") return "Dispatching…";
    if (status === "running") return "Inbox Swarm running…";
    if (speaking) return "Speaking…";
    if (status === "done") return "Complete";
    if (status === "failed") return "Halted";
    return "Standby";
  }, [listening, transcribing, status, speaking]);

  const audioStateLabel = listening
    ? "Recording"
    : transcribing
      ? "Transcribing"
      : speaking
        ? "Speaking"
        : "Idle";

  const running = status === "queued" || status === "running";
  const flaggedDrafts = drafts.filter((d) => d.flagged).length;

  return (
    <div className="cine-stage">
      <div className="cine-stage-sweep" />
      {error && (
        <div
          role="alert"
          style={{
            position: "fixed",
            top: 16,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 50,
            display: "flex",
            alignItems: "center",
            gap: 10,
            maxWidth: "min(90vw, 720px)",
            padding: "10px 14px",
            borderRadius: 8,
            background: "color-mix(in oklch, var(--st-fail) 18%, #0a0e14)",
            border: "1px solid var(--st-fail)",
            color: "var(--st-fail)",
            font: "500 13px/1.3 var(--font-mono, ui-monospace, monospace)",
            letterSpacing: "0.02em",
            boxShadow: "0 0 24px color-mix(in oklch, var(--st-fail) 35%, transparent)",
          }}
        >
          <Icon name="x" size={14} />
          <span style={{ flex: 1 }}>{error}</span>
          <button
            onClick={() => setError(null)}
            style={{
              background: "transparent",
              border: "1px solid color-mix(in oklch, var(--st-fail) 50%, transparent)",
              color: "var(--st-fail)",
              borderRadius: 5,
              padding: "2px 8px",
              cursor: "pointer",
              font: "inherit",
            }}
          >
            dismiss
          </button>
        </div>
      )}
      <FrameScaler>
        {/* ---------------- TOP BAR ---------------- */}
        <header className="cine-top">
          <div className="cine-id">
            <div className="mark">
              <ArcMark size={38} />
            </div>
            <div>
              <h1>J.A.R.V.I.S</h1>
              <div className="obj">
                OBJECTIVE · <b>INBOX AGENT</b>
              </div>
            </div>
          </div>
          <div className="cine-badges">
            <span className="cine-badge">
              <span className="d" /> ONLINE
            </span>
            <span className="cine-badge">
              <Icon name="mail" size={12} /> GMAIL
            </span>
          </div>
          <div className="cine-top-r">
            <div className="cine-coords">
              <div>
                <span className="k">JOB</span> {jobId ? jobId.slice(0, 8) : "—"}
              </div>
              <div>
                <span className="k">STATUS</span> {status.toUpperCase()}
              </div>
            </div>
            <div className="cine-clock">
              <div className="t">{now ? fmtClock(now) : "--:--:--"}</div>
              <div className="d">{now ? now.toDateString().toUpperCase() : ""}</div>
            </div>
          </div>
        </header>

        {/* ---------------- LEFT COLUMN ---------------- */}
        <aside className="cine-col left">
          <section className="cine-panel">
            <div className="cine-ph">
              <span className="tick" />
              <span className="cap">System Vitals</span>
              <span className="ph-r">LIVE</span>
            </div>
            <div className="vitals-body">
              <Vital k="Emails" pct={topEmails.length ? 1 : 0.1} v={`${topEmails.length}`} />
              <Vital k="Drafts" pct={drafts.length ? 1 : 0.05} v={`${drafts.length}`} />
              <Vital
                k="Flagged"
                pct={flaggedDrafts ? 1 : 0}
                v={`${flaggedDrafts}`}
                warn={flaggedDrafts > 0}
              />
              <div className="vital-sep" />
              <div className="vital txt">
                <span className="vk">Macro</span>
                <span className="vt">INBOX AGENT</span>
              </div>
              <div className="vital txt">
                <span className="vk">Phase</span>
                <span className="vt">{phase}</span>
              </div>
            </div>
          </section>

          <section className="cine-panel telemetry">
            <div className="cine-ph">
              <span className="tick" />
              <span className="cap">Telemetry</span>
              <span className="ph-r">{events.length} EV</span>
            </div>
            <div className="telemetry-body">
              {events.length === 0 ? (
                <div className="tlm-line">
                  <span className="tt">--:--</span>
                  <span className="tm">awaiting dispatch…</span>
                </div>
              ) : (
                events.map((e) => {
                  const lv = levelOf(e);
                  return (
                    <div key={e.id} className={`tlm-line lv-${lv}`}>
                      <span className="tt">
                        {new Date(e.ts).toLocaleTimeString("en-GB", {
                          hour12: false,
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </span>
                      <span className="tm">
                        <span className="who">{e.step}</span> · {e.message}
                      </span>
                    </div>
                  );
                })
              )}
              <div ref={tlmEndRef} />
            </div>
          </section>
        </aside>

        {/* ---------------- CENTRE ORB ---------------- */}
        <main className="cine-center">
          <div className="orb-stack">
            <CoreRings size={540} progress={progress} status={status} />
            <div className="orb-canvas-wrap">
              <ParticleOrb hsl={INBOX_HSL} state={orbState} size={410} />
            </div>
            <div className="orb-readout">
              <div className="nm">{running || status === "done" ? "INBOX AGENT" : "JARVIS CORE"}</div>
              <div className="pct">{Math.round(progress * 100)}%</div>
              <div className="ph">{phase}</div>
            </div>
          </div>
        </main>

        {/* ---------------- RIGHT COLUMN ---------------- */}
        <aside className="cine-col right">
          <section className="cine-panel">
            <div className="cine-ph">
              <span className="tick" />
              <span className="cap">Audio I/O</span>
              <span className={`ph-r`}>{micAvailable ? "MIC OK" : "MIC OFF"}</span>
            </div>
            <div className="audio-body">
              <div className={`audio-wave ${listening || speaking ? "on" : ""}`}>
                {Array.from({ length: 28 }).map((_, i) => (
                  <i key={i} />
                ))}
              </div>
              <div className="audio-row">
                <span className="lab">In</span>
                <span className={`txt ${transcript ? "" : "dim"}`}>
                  {transcript || "hold the mic & speak…"}
                </span>
              </div>
              <div className="audio-row">
                <span className="lab">Out</span>
                <span className={`txt ${spoken ? "" : "dim"}`}>
                  {spoken || "spoken summary on completion"}
                </span>
              </div>
              <div className={`audio-state ${listening || transcribing || speaking ? "" : "idle"}`}>
                <span className="d" /> {audioStateLabel}
              </div>
              {!micAvailable && (
                <form className="audio-fallback" onSubmit={submitText}>
                  <input
                    type="text"
                    placeholder="type a command…"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                  />
                  <button type="submit" className="cine-btn sm" disabled={running}>
                    Send
                  </button>
                </form>
              )}
            </div>
          </section>

          <section className="cine-panel">
            <div className="cine-ph">
              <span className="tick" />
              <span className="cap">Diagnostics</span>
            </div>
            <div className="diag-body">
              <Diag k="STT" v="Deepgram" accent />
              <Diag k="TTS" v="ElevenLabs" accent />
              <Diag k="Swarm" v="n8n Cloud" />
              <Diag k="Stream" v="Supabase RT" />
              <Diag k="Top emails" v={`${topEmails.length}`} />
              <Diag k="Drafts" v={`${drafts.length}`} warn={flaggedDrafts > 0} />
              {error && <Diag k="Error" v={error} warn span />}
            </div>
          </section>
        </aside>

        {/* ---------------- BOTTOM STRIP ---------------- */}
        <footer className="cine-bottom">
          <div className="cine-panel macro-strip">
            <div className="ms-head">
              <span className="tick" />
              <span className="cap">Macro-Agent · Inbox</span>
              <span className="txrx">
                <span className={listening ? "on" : ""}>● TX</span>
                <span className={speaking ? "on" : ""}>● RX</span>
              </span>
            </div>
            <div className="ms-body">
              <div className="ms-main">
                <div className="ms-orbicon">
                  <Icon name="mail" size={26} />
                </div>
                <div className="ms-info">
                  <div className="ms-name-row">
                    <span className="ms-name">INBOX</span>
                    <span className="ms-role">{phase}</span>
                  </div>
                  <div className="ms-lines">
                    <div className="ms-line">
                      <span className="li">Command</span>
                      <span className={`lx ${transcript ? "" : "dim"}`}>
                        {transcript || "awaiting voice command"}
                      </span>
                    </div>
                    <div className="ms-line">
                      <span className="li">Jarvis</span>
                      <span className={`lx jarvis ${spoken ? "" : "dim"}`}>
                        {spoken || "—"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="ms-right">
                <div className="ms-actions">
                  {micAvailable ? (
                    <button
                      className={`cine-btn primary cine-ptt ${listening ? "live" : ""}`}
                      disabled={running || transcribing}
                      onMouseDown={beginRecording}
                      onMouseUp={endRecording}
                      onMouseLeave={() => listening && endRecording()}
                      onTouchStart={(e) => {
                        e.preventDefault();
                        beginRecording();
                      }}
                      onTouchEnd={(e) => {
                        e.preventDefault();
                        endRecording();
                      }}
                    >
                      <Icon name="mic" size={14} /> {listening ? "Listening…" : "Hold to talk"}
                    </button>
                  ) : (
                    <span className="cine-btn ghost">
                      <Icon name="mic" size={14} /> Mic off — type below
                    </span>
                  )}
                  <button
                    className="cine-btn ghost sm"
                    onClick={() => setMuted((m) => !m)}
                    title={muted ? "Unmute Jarvis" : "Mute Jarvis"}
                  >
                    <Icon name={muted ? "mute" : "volume"} size={14} />
                  </button>
                  <button
                    className="cine-btn sm"
                    disabled={topEmails.length === 0 && drafts.length === 0}
                    onClick={() => setOverlayOpen(true)}
                  >
                    <Icon name="grid" size={14} /> Results
                  </button>
                </div>
              </div>
            </div>
          </div>
        </footer>
      </FrameScaler>

      {overlayOpen && (
        <ArtifactOverlay
          tab={tab}
          setTab={setTab}
          topEmails={topEmails}
          drafts={drafts}
          spoken={spoken}
          onClose={() => setOverlayOpen(false)}
        />
      )}
    </div>
  );
}

/* ---------- frame scaler (1600x900 letterbox) ---------- */
function FrameScaler({ children }: { children: React.ReactNode }) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () =>
      setScale(Math.min(window.innerWidth / 1600, window.innerHeight / 900));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <div
      className="cine-frame"
      style={{ transform: `translate(-50%, -50%) scale(${scale})` }}
    >
      {children}
    </div>
  );
}

function Vital({ k, pct, v, warn }: { k: string; pct: number; v: string; warn?: boolean }) {
  return (
    <div className="vital">
      <span className="vk">{k}</span>
      <span className="vtrack">
        <i className={warn ? "warn" : ""} style={{ width: `${Math.round(pct * 100)}%` }} />
      </span>
      <span className="vv">{v}</span>
    </div>
  );
}

function Diag({
  k,
  v,
  accent,
  warn,
  span,
}: {
  k: string;
  v: string;
  accent?: boolean;
  warn?: boolean;
  span?: boolean;
}) {
  return (
    <div className={`diag-row ${span ? "span" : ""}`}>
      <span className="k">{k}</span>
      <span className={`v ${accent ? "accent" : ""} ${warn ? "warn" : ""}`} title={v}>
        {v}
      </span>
    </div>
  );
}

/* ---------- artifact overlay (results) ---------- */
function ArtifactOverlay({
  tab,
  setTab,
  topEmails,
  drafts,
  spoken,
  onClose,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  topEmails: TopEmail[];
  drafts: DraftReply[];
  spoken: string;
  onClose: () => void;
}) {
  return (
    <div className="artifact-overlay" onClick={onClose}>
      <div className="cine-panel artifact-modal" onClick={(e) => e.stopPropagation()}>
        <div className="panel-title">
          <h3>
            <span className="tick" style={{ display: "inline-block", marginRight: 8 }} />
            Inbox Results
          </h3>
          <div className="artifact-tabs">
            <button className={`art-tab ${tab === 0 ? "on" : ""}`} onClick={() => setTab(0)}>
              Top Emails
            </button>
            <button className={`art-tab ${tab === 1 ? "on" : ""}`} onClick={() => setTab(1)}>
              Drafts
            </button>
            <button className={`art-tab ${tab === 2 ? "on" : ""}`} onClick={() => setTab(2)}>
              Digest
            </button>
          </div>
          <button className="am-close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="artifact-body">
          {tab === 0 && <EmailsTab emails={topEmails} />}
          {tab === 1 && <DraftsTab drafts={drafts} />}
          {tab === 2 && <DigestTab emails={topEmails} spoken={spoken} />}
        </div>
      </div>
    </div>
  );
}

function EmailsTab({ emails }: { emails: TopEmail[] }) {
  if (!emails.length) return <div className="art-empty">No prioritized emails yet.</div>;
  return (
    <>
      {emails.map((e, i) => (
        <div key={i} className="email-row">
          <span className={`email-pri p-${e.priority}`} />
          <div className="email-main">
            <div className="er-top">
              <span className="from">{e.from}</span>
              <span className="when">{e.when}</span>
            </div>
            <span className="subj">{e.subject}</span>
            {e.summary && <span className="email-summary">{e.summary}</span>}
            {e.next_step && <span className="email-summary">→ {e.next_step}</span>}
          </div>
          {e.tag && <span className="email-tag">{e.tag}</span>}
        </div>
      ))}
    </>
  );
}

function DraftsTab({ drafts }: { drafts: DraftReply[] }) {
  if (!drafts.length) return <div className="art-empty">No drafts generated.</div>;
  return (
    <>
      {drafts.map((d, i) => (
        <div key={i} className="email-row" style={{ flexDirection: "column" }}>
          <div className="er-top">
            <span className="from">To: {d.to}</span>
            {d.flagged && <span className="email-tag">Tone check</span>}
          </div>
          <span className="subj">{d.subject}</span>
          <div className="draft-box">
            <span className="dl">Draft reply</span>
            {d.body}
          </div>
          {d.gmailUrl && (
            <a className="draft-link" href={d.gmailUrl} target="_blank" rel="noopener noreferrer">
              <Icon name="external" size={12} /> Open in Gmail draft
            </a>
          )}
        </div>
      ))}
    </>
  );
}

function DigestTab({ emails, spoken }: { emails: TopEmail[]; spoken: string }) {
  return (
    <>
      {spoken && (
        <div className="draft-box" style={{ marginBottom: 16 }}>
          <span className="dl">Spoken summary</span>
          {spoken}
        </div>
      )}
      {emails.length === 0 ? (
        <div className="art-empty">No digest yet.</div>
      ) : (
        emails.map((e, i) => (
          <div key={i} className="pri-item">
            <span className="rank">{i + 1}</span>
            <div className="pt">
              <div className="nm">
                {e.from} — {e.subject}
              </div>
            </div>
            <span className={`email-pri p-${e.priority}`} style={{ height: 18 }} />
          </div>
        ))
      )}
    </>
  );
}
