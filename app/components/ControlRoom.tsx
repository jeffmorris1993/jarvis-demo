"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type {
  DraftReply,
  JobStatus,
  Telemetry,
  TelemetryLevel,
  TopEmail,
} from "@/lib/types";

import { CoreRings } from "./CoreRings";
import { Icon, ArcMark } from "./icons";
import { ParticleOrb, type OrbState } from "./ParticleOrb";

/* Each capability ("swarm") gets its own identity so the HUD shows which one is
   live. JARVIS' orchestrator/conversation stays blue; a swarm recolors the orb
   and the whole HUD (--accent-hue) the moment the router hands off to it.
   `orb` is HSL for the particle orb; `hue` is the oklch hue the CSS theme uses. */
type Swarm = "general" | "inbox" | "encouragement" | "diagram";
const SWARM: Record<
  Swarm,
  { label: string; short: string; icon: string; orb: [number, number, number]; hue: number }
> = {
  general: { label: "JARVIS CORE", short: "JARVIS", icon: "cpu", orb: [212, 90, 62], hue: 250 },
  inbox: { label: "INBOX AGENT", short: "INBOX", icon: "mail", orb: [188, 92, 62], hue: 195 },
  encouragement: {
    label: "ENCOURAGEMENT",
    short: "ENCOURAGE",
    icon: "volume",
    orb: [42, 95, 62],
    hue: 85,
  },
  diagram: { label: "SYSTEM DIAGRAM", short: "DIAGRAM", icon: "grid", orb: [275, 80, 66], hue: 300 },
};

/* always-on voice tuning. RMS is normalized 0..1 from the analyser time-domain
   signal; thresholds are deliberately conservative to avoid false triggers. */
const VAD_START = 0.05; // rms above this = speech begins
const VAD_END = 0.03; // rms below this = (toward) silence
const SILENCE_MS = 1000; // trailing silence that ends an utterance
const MIN_SPEECH_MS = 220; // ignore blips shorter than this
const MAX_SEG_MS = 12000; // force-flush a runaway segment
const CONVO_WINDOW_MS = 15000; // after being addressed, follow-ups skip the wake word
const VAD_BARGE = 0.07; // speech this loud while Jarvis talks counts as a barge-in
const BARGE_MS = 250; // sustained (dip-tolerant) speech needed to cut him off

/* Levenshtein distance — used to fuzzily recognize "jarvis" however Deepgram
   spells it, so any greeting works as long as a Jarvis-like word is present. */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[n];
}

/* Wake on any word resembling "jarvis" (substring or small edit distance),
   anywhere in the sentence — "what's up Jarvis", "hey Jarvis", a bare "Jarvis".
   Returns the command with the wake word removed. */
function detectWake(text: string): { hit: boolean; command: string } {
  const words = text.split(/\s+/);
  const idx = words.findIndex((raw) => {
    const w = raw.toLowerCase().replace(/[^a-z]/g, "");
    if (w.length < 4) return false;
    return w.includes("jarv") || w.includes("arvis") || editDistance(w, "jarvis") <= 2;
  });
  if (idx < 0) return { hit: false, command: text };
  const command = words
    .filter((_, i) => i !== idx)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return { hit: true, command };
}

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
  scripture: 0.6,
  draft: 0.9,
  safety: 0.94,
  execute: 0.97,
};

/* agent tool name -> telemetry step (so the progress dial + feed line up) */
const TOOL_STEP: Record<string, string> = {
  prioritize_inbox: "prioritize",
  find_email: "find",
  draft_reply: "draft",
  send_draft: "execute",
  find_scripture: "scripture",
};

function describeTool(tool: string, input: Record<string, unknown>): string {
  switch (tool) {
    case "router":
      return `Routed to ${String(input.intent ?? "inbox")}`;
    case "prioritize_inbox":
      return input.since
        ? `Prioritizing inbox since ${String(input.since).slice(0, 10)}`
        : "Prioritizing inbox";
    case "find_email":
      return `Looking for “${String(input.query ?? "")}”`;
    case "draft_reply":
      return `Drafting reply — ${String(input.subject ?? "")}`;
    case "send_draft":
      return "Sending the approved draft";
    case "find_scripture":
      return `Finding scripture — ${String(input.feeling ?? "encouragement")}`;
    case "show_diagram":
      return "Rendering the system diagram";
    default:
      return tool;
  }
}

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
  const [status, setStatus] = useState<JobStatus | "idle">("idle");
  const [events, setEvents] = useState<Telemetry[]>([]);
  const [topEmails, setTopEmails] = useState<TopEmail[]>([]);
  const [drafts, setDrafts] = useState<DraftReply[]>([]);
  const [spoken, setSpoken] = useState<string>("");
  const [swarm, setSwarm] = useState<Swarm>("general");

  const [listening, setListening] = useState(false);
  const [alwaysOn, setAlwaysOn] = useState(true);
  const [hearing, setHearing] = useState(false);
  const [liveAction, setLiveAction] = useState("");
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micAvailable, setMicAvailable] = useState(true);
  const [transcript, setTranscript] = useState("");
  const [textInput, setTextInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [overlayOpen, setOverlayOpen] = useState(false);
  const [diagramOpen, setDiagramOpen] = useState(false);
  const [tab, setTab] = useState<Tab>(0);
  const [displayProgress, setDisplayProgress] = useState(0);
  const [stageTarget, setStageTarget] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tlmEndRef = useRef<HTMLDivElement | null>(null);
  const errorSaid = useRef(false);
  const sessionIdRef = useRef<string>("");

  /* always-on voice plumbing (refs so the VAD loop never reads stale state) */
  const mutedRef = useRef(false);
  const speakingRef = useRef(false);
  const processingRef = useRef(false);
  const convoUntilRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const segRecRef = useRef<MediaRecorder | null>(null);
  const segChunksRef = useRef<Blob[]>([]);
  const segMimeRef = useRef<string>("audio/webm");
  const segStartRef = useRef(0);
  const silenceStartRef = useRef(0);
  const bargeFramesRef = useRef(0);

  /* spoken-reply pipeline: sentences are queued and played in order as they
     stream in, so Jarvis starts talking before the full reply is generated.
     stopSpeaking()/interrupt() drain the queue so the user can cut him off. */
  const ttsQueueRef = useRef<string[]>([]);
  const ttsBusyRef = useRef(false);
  const speakBufRef = useRef("");
  const genAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  /* clock (also mints the session id client-side to avoid SSR hydration drift) */
  useEffect(() => {
    if (!sessionIdRef.current) sessionIdRef.current = crypto.randomUUID();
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

  /* Escape interrupts Jarvis — stop speaking and abort any in-flight reply */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") interrupt();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  /* speak a short apology once, when the run fails (the reply itself is now
     spoken sentence-by-sentence as it streams in startRun). */
  useEffect(() => {
    if (status !== "failed" || muted || errorSaid.current) return;
    errorSaid.current = true;
    enqueueSpeech("Sorry, I ran into a problem and couldn't finish that request. Check the diagnostics panel.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, muted]);

  /* stall watchdog: fail the run if no telemetry arrives within the window */
  useEffect(() => {
    if (status !== "queued" && status !== "running") return;
    const id = setTimeout(() => {
      setStatus("failed");
      setError("Jarvis stalled — no response within 45s. Check the agent endpoint.");
    }, 45000);
    return () => clearTimeout(id);
  }, [status, events.length]);

  /* ---------- voice + dispatch ---------- */
  type StreamEvent = {
    type: string;
    intent?: string;
    step?: string;
    input?: Record<string, unknown>;
    text?: string;
    emails?: TopEmail[];
    draft?: { to: string; subject: string; body: string } | null;
    error?: unknown;
  };

  async function startRun(text: string) {
    const t = text.trim();
    if (!t) return;
    stopSpeaking(); // a new command supersedes whatever Jarvis was saying
    setError(null);
    setSpoken("");
    setLiveAction("Routing…");
    errorSaid.current = false;
    speakBufRef.current = "";
    setTranscript(t);
    setStatus("running");
    setStageTarget((s) => Math.max(s, 0.18));
    setDisplayProgress((p) => Math.max(p, 0.1));

    const ctrl = new AbortController();
    genAbortRef.current = ctrl;
    const base = Date.now();
    let seq = 0;
    let acc = "";
    let turnIntent = "";
    const turnActivity: string[] = [];
    const pushEvent = (step: string, message: string) =>
      setEvents((prev) => [
        ...prev,
        { id: `${base}-${seq++}`, job_id: sessionIdRef.current, ts: new Date().toISOString(), step, message, data: null },
      ]);

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionIdRef.current, text: t }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error ?? "agent error");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalEmails: TopEmail[] | null = null;
      let finalDraft: { to: string; subject: string; body: string } | null = null;

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          let msg: StreamEvent;
          try {
            msg = JSON.parse(line) as StreamEvent;
          } catch {
            continue;
          }

          if (msg.type === "intent" && msg.intent) {
            turnIntent = msg.intent;
            if (msg.intent in SWARM) setSwarm(msg.intent as Swarm);
            pushEvent("router", `Routed to ${msg.intent}`);
            setStageTarget((s) => Math.max(s, STEP_PROGRESS.router));
          } else if (msg.type === "tool" && msg.step) {
            turnActivity.push(msg.step);
            const step = TOOL_STEP[msg.step] ?? msg.step;
            const label = describeTool(msg.step, msg.input ?? {});
            pushEvent(step, label);
            setLiveAction(label);
            const p = STEP_PROGRESS[step];
            if (p != null) setStageTarget((s) => Math.max(s, p));
            if (msg.step === "show_diagram") setDiagramOpen(true);
          } else if (msg.type === "delta" && msg.text) {
            acc += msg.text;
            setSpoken(acc);
            setLiveAction("Responding…");
            feedSpeech(msg.text);
            setStageTarget((s) => Math.max(s, Math.min(0.92, 0.6 + acc.length / 1600)));
          } else if (msg.type === "final") {
            if (msg.text) {
              acc = msg.text;
              setSpoken(acc);
            }
            finalEmails = Array.isArray(msg.emails) ? msg.emails : null;
            finalDraft = msg.draft ?? null;
          } else if (msg.type === "error") {
            throw new Error(String(msg.error));
          }
        }
      }

      feedSpeech("", true); // speak any trailing partial sentence

      // Inbox artifacts only on inbox turns; open straight to the relevant tab
      // (draft vs. triage) based on which tool actually ran this turn.
      if (turnIntent === "inbox") {
        if (finalEmails) setTopEmails(finalEmails);
        if (finalDraft) {
          setDrafts([{ to: finalDraft.to, subject: finalDraft.subject, body: finalDraft.body }]);
        }
        if (turnActivity.includes("draft_reply")) {
          setTab(1);
          setOverlayOpen(true);
        } else if (turnActivity.includes("prioritize_inbox")) {
          setTab(0);
          setOverlayOpen(true);
        }
      }

      setLiveAction("");
      setStatus("done");
      setDisplayProgress(1);
      // muted runs make no audio, so reopen the hands-free window directly
      if (mutedRef.current) convoUntilRef.current = Date.now() + CONVO_WINDOW_MS;
    } catch (e) {
      setLiveAction("");
      if ((e as Error).name === "AbortError") {
        setStatus("idle"); // user interrupted — quietly return to standby
      } else {
        setError(String(e));
        setStatus("failed");
      }
    } finally {
      genAbortRef.current = null;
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

  /* Buffer streamed text and release complete sentences to the speech queue, so
     Jarvis starts speaking the first sentence while the rest still generates.
     Boundaries require trailing whitespace so "3.14" or "U.S." aren't split. */
  function feedSpeech(chunk: string, flush = false) {
    speakBufRef.current += chunk;
    if (flush) {
      const rest = speakBufRef.current.trim();
      speakBufRef.current = "";
      if (rest) enqueueSpeech(rest);
      return;
    }
    for (;;) {
      const buf = speakBufRef.current;
      const m = /[.!?]+\s/.exec(buf);
      if (!m) break;
      const end = m.index + m[0].length;
      const sentence = buf.slice(0, end).trim();
      speakBufRef.current = buf.slice(end);
      if (sentence) enqueueSpeech(sentence);
    }
  }

  function enqueueSpeech(text: string) {
    const t = text.trim();
    if (!t || mutedRef.current) return;
    ttsQueueRef.current.push(t);
    if (!ttsBusyRef.current) void playNextSentence();
  }

  async function playNextSentence() {
    if (!ttsBusyRef.current) {
      ttsBusyRef.current = true;
      setSpeaking(true);
      speakingRef.current = true;
    }
    const next = ttsQueueRef.current.shift();
    if (next == null) {
      ttsBusyRef.current = false;
      setSpeaking(false);
      speakingRef.current = false;
      // keep the conversation open so a hands-free follow-up needs no wake word
      convoUntilRef.current = Date.now() + CONVO_WINDOW_MS;
      return;
    }
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: next }),
      });
      if (!ttsBusyRef.current) return; // interrupted while fetching
      if (!res.ok) {
        void playNextSentence();
        return;
      }
      const buf = await res.arrayBuffer();
      if (!ttsBusyRef.current) return;
      const url = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.src = url;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        void playNextSentence();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        void playNextSentence();
      };
      await audio.play().catch(() => {});
    } catch {
      void playNextSentence();
    }
  }

  /* Cut Jarvis off: drain the queue and stop the current clip. */
  function stopSpeaking() {
    ttsBusyRef.current = false;
    ttsQueueRef.current = [];
    speakBufRef.current = "";
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {}
      audio.removeAttribute("src");
    }
    setSpeaking(false);
    speakingRef.current = false;
    convoUntilRef.current = Date.now() + CONVO_WINDOW_MS;
  }

  /* Full interruption: stop speaking AND abort an in-flight generation. */
  function interrupt() {
    genAbortRef.current?.abort();
    processingRef.current = false;
    stopSpeaking();
  }

  function submitText(e: React.FormEvent) {
    e.preventDefault();
    const t = textInput.trim();
    if (!t) return;
    setTextInput("");
    void startRun(t);
  }

  /* ---------- always-on (wake-word) voice ---------- */
  function toggleAlwaysOn() {
    setAlwaysOn((on) => !on);
  }

  useEffect(() => {
    if (!alwaysOn) return;
    void startAlwaysOn();
    return () => stopAlwaysOn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alwaysOn]);

  async function startAlwaysOn() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      // Browsers may open the context suspended until a user gesture; resume now,
      // and again on the first interaction so the VAD always gets samples.
      void ctx.resume().catch(() => {});
      const resumeOnGesture = () => {
        void ctx.resume().catch(() => {});
        window.removeEventListener("pointerdown", resumeOnGesture);
        window.removeEventListener("keydown", resumeOnGesture);
      };
      window.addEventListener("pointerdown", resumeOnGesture);
      window.addEventListener("keydown", resumeOnGesture);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;
      const buf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      segStartRef.current = 0;
      silenceStartRef.current = 0;
      vadTimerRef.current = setInterval(() => vadTick(buf), 50);
      setListening(true);
    } catch {
      setMicAvailable(false);
      setError("Microphone unavailable — use text input.");
      setAlwaysOn(false);
    }
  }

  function stopAlwaysOn() {
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    cancelSegment();
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setListening(false);
    setHearing(false);
  }

  function vadTick(buf: Uint8Array<ArrayBuffer>) {
    const analyser = analyserRef.current;
    if (!analyser) return;
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    const now = performance.now();

    // While Jarvis speaks or thinks, listen only for a loud, sustained barge-in.
    // Echo cancellation keeps his own voice below VAD_BARGE; a real interruption
    // cuts him off and starts capturing the new utterance.
    if (speakingRef.current || processingRef.current) {
      if (segRecRef.current) cancelSegment();
      // Dip-tolerant counter: natural speech (and echo-cancelled gaps) dips below
      // threshold between syllables, so a strict "continuous" timer almost never
      // fires. Accumulate loud frames and decay quiet ones instead.
      if (rms > VAD_BARGE) bargeFramesRef.current += 1;
      else bargeFramesRef.current = Math.max(0, bargeFramesRef.current - 1);
      if (bargeFramesRef.current >= Math.round(BARGE_MS / 50)) {
        bargeFramesRef.current = 0;
        interrupt();
        startSegment(now);
      }
      return;
    }
    bargeFramesRef.current = 0;

    if (segRecRef.current) {
      if (rms < VAD_END) {
        if (silenceStartRef.current === 0) silenceStartRef.current = now;
        else if (now - silenceStartRef.current > SILENCE_MS) finalizeSegment();
      } else {
        silenceStartRef.current = 0;
      }
      if (now - segStartRef.current > MAX_SEG_MS) finalizeSegment();
    } else if (rms > VAD_START) {
      startSegment(now);
    }
  }

  function startSegment(now: number) {
    const stream = streamRef.current;
    if (!stream) return;
    segChunksRef.current = [];
    const rec = new MediaRecorder(stream);
    segMimeRef.current = rec.mimeType || "audio/webm";
    rec.ondataavailable = (e) => e.data.size && segChunksRef.current.push(e.data);
    rec.onstop = onSegmentStop;
    segRecRef.current = rec;
    segStartRef.current = now;
    silenceStartRef.current = 0;
    rec.start();
    setHearing(true);
  }

  function finalizeSegment() {
    const rec = segRecRef.current;
    segRecRef.current = null;
    setHearing(false);
    if (rec && rec.state !== "inactive") rec.stop(); // fires onSegmentStop
  }

  function cancelSegment() {
    const rec = segRecRef.current;
    segRecRef.current = null;
    segChunksRef.current = [];
    setHearing(false);
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      rec.stop();
    }
  }

  function onSegmentStop() {
    const dur = performance.now() - segStartRef.current;
    const chunks = segChunksRef.current;
    segChunksRef.current = [];
    if (dur < MIN_SPEECH_MS || !chunks.length) return;
    void processUtterance(new Blob(chunks, { type: segMimeRef.current }));
  }

  async function processUtterance(blob: Blob) {
    if (!blob.size) return;
    processingRef.current = true;
    setTranscribing(true);
    try {
      const res = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type || "audio/webm" },
        body: blob,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "transcription failed");
      let text: string = (json.transcript ?? "").trim();
      if (!text) return;

      const inWindow = convoUntilRef.current > Date.now();
      if (!inWindow) {
        // not currently being addressed — wake on any sentence naming Jarvis
        const { hit, command } = detectWake(text);
        if (!hit) return;
        text = command;
        if (!text) {
          // just "Jarvis" (or a bare greeting) — acknowledge and open the window
          convoUntilRef.current = Date.now() + CONVO_WINDOW_MS;
          if (!mutedRef.current) enqueueSpeech("Yes?");
          return;
        }
      }
      convoUntilRef.current = Date.now() + CONVO_WINDOW_MS;
      await startRun(text);
    } catch (e) {
      setError(String(e));
    } finally {
      setTranscribing(false);
      processingRef.current = false;
    }
  }

  const phase = useMemo(() => {
    if (hearing) return "Hearing you…";
    if (transcribing) return "Transcribing…";
    if (speaking) return "Speaking…";
    if ((status === "running" || status === "queued") && liveAction) return liveAction;
    if (status === "running" || status === "queued") return "Jarvis thinking…";
    if (listening) return "Listening…";
    if (status === "done") return "Complete";
    if (status === "failed") return "Halted";
    return "Standby";
  }, [hearing, transcribing, speaking, status, liveAction, listening]);

  const audioStateLabel = listening
    ? "Recording"
    : transcribing
      ? "Transcribing"
      : speaking
        ? "Speaking"
        : "Idle";

  const running = status === "queued" || status === "running";
  const flaggedDrafts = drafts.filter((d) => d.flagged).length;
  const active = SWARM[swarm];

  return (
    <div className="cine-stage" style={{ ["--accent-hue" as string]: active.hue }}>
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
                OBJECTIVE · <b>{active.label}</b>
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
                <span className="k">SESSION</span> {now ? sessionIdRef.current.slice(0, 8) : "—"}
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
                <span className="vt">{active.label}</span>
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
              <ParticleOrb hsl={active.orb} state={orbState} size={410} />
            </div>
            <div className="orb-readout">
              <div className="nm">{active.label}</div>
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
              <Diag k="Agent" v="GPT-4o" accent />
              <Diag k="SDK" v="Vercel AI" />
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
              <span className="cap">Macro-Agent · {active.short}</span>
              <span className="txrx">
                <span className={listening ? "on" : ""}>● TX</span>
                <span className={speaking ? "on" : ""}>● RX</span>
              </span>
            </div>
            <div className="ms-body">
              <div className="ms-main">
                <div className="ms-orbicon">
                  <Icon name={active.icon} size={26} />
                </div>
                <div className="ms-info">
                  <div className="ms-name-row">
                    <span className="ms-name">{active.short}</span>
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
                  {micAvailable && (
                    <button
                      className={`cine-btn sm ${alwaysOn ? "primary" : "ghost"}`}
                      onClick={toggleAlwaysOn}
                      title='Always-on — say "Jarvis" to wake'
                    >
                      <Icon name="mic" size={14} /> {alwaysOn ? "Always-on" : "Hands-free"}
                    </button>
                  )}
                  {!micAvailable ? (
                    <span className="cine-btn ghost">
                      <Icon name="mic" size={14} /> Mic off — type below
                    </span>
                  ) : alwaysOn ? (
                    <span className={`cine-btn primary cine-ptt ${hearing ? "live" : ""}`}>
                      <Icon name="mic" size={14} /> {hearing ? "Hearing you…" : "Say “Jarvis”"}
                    </span>
                  ) : (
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
                  )}
                  {(speaking || running) && (
                    <button
                      className="cine-btn sm"
                      onClick={interrupt}
                      title="Interrupt Jarvis (Esc)"
                    >
                      <Icon name="x" size={14} /> Stop
                    </button>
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
                  <button className="cine-btn ghost sm" onClick={() => setDiagramOpen(true)}>
                    <Icon name="grid" size={14} /> How it works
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

      {diagramOpen && <DiagramOverlay onClose={() => setDiagramOpen(false)} />}
    </div>
  );
}

/* ---------- how-it-works diagram overlay ---------- */
function DiagramNode({
  title,
  sub,
  accent,
}: {
  title: string;
  sub: string;
  accent?: boolean;
}) {
  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        padding: "12px 14px",
        borderRadius: 8,
        border: `1px solid ${accent ? "var(--st-accent, #4fd8ff)" : "color-mix(in oklch, #4fd8ff 28%, transparent)"}`,
        background: accent
          ? "color-mix(in oklch, #4fd8ff 14%, #0a0e14)"
          : "color-mix(in oklch, #4fd8ff 5%, #0a0e14)",
        textAlign: "center",
      }}
    >
      <div
        style={{
          font: "600 13px/1.2 var(--font-mono, ui-monospace, monospace)",
          letterSpacing: "0.04em",
          color: "#e8f7ff",
        }}
      >
        {title}
      </div>
      <div
        style={{
          marginTop: 4,
          font: "400 11px/1.3 var(--font-mono, ui-monospace, monospace)",
          color: "color-mix(in oklch, #9fd4e8 80%, transparent)",
        }}
      >
        {sub}
      </div>
    </div>
  );
}

function DiagramArrow({ label }: { label?: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 2,
        padding: "2px 0",
        color: "color-mix(in oklch, #4fd8ff 60%, transparent)",
      }}
    >
      {label && (
        <span
          style={{
            font: "400 10px/1 var(--font-mono, ui-monospace, monospace)",
            letterSpacing: "0.05em",
            color: "color-mix(in oklch, #9fd4e8 70%, transparent)",
          }}
        >
          {label}
        </span>
      )}
      <span style={{ fontSize: 16, lineHeight: 1 }}>↓</span>
    </div>
  );
}

function DiagramOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="artifact-overlay" onClick={onClose}>
      <div
        className="cine-panel artifact-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 620 }}
      >
        <div className="panel-title">
          <h3>
            <span className="tick" style={{ display: "inline-block", marginRight: 8 }} />
            How JARVIS Works
          </h3>
          <button className="am-close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="artifact-body" style={{ display: "flex", flexDirection: "column" }}>
          <DiagramNode title="YOU SPEAK" sub="hold-to-talk or always-on wake word" />
          <DiagramArrow label="audio" />
          <DiagramNode title="DEEPGRAM" sub="speech → text" />
          <DiagramArrow label="transcript" />
          <DiagramNode title="INTENT ROUTER" sub="gpt-4o-mini picks the capability" accent />
          <DiagramArrow label="routes to" />
          <div style={{ display: "flex", gap: 8 }}>
            <DiagramNode title="INBOX AGENT" sub="triage · draft · send" />
            <DiagramNode title="ENCOURAGEMENT" sub="scripture comfort" />
            <DiagramNode title="CONVERSATION" sub="chat · diagram" />
          </div>
          <DiagramArrow label="calls tools" />
          <DiagramNode title="TOOLS" sub="Gmail API · scripture library" />
          <DiagramArrow label="before sending" />
          <DiagramNode title="YOUR APPROVAL" sub="JARVIS reads it back, you confirm" accent />
          <DiagramArrow label="reply" />
          <DiagramNode title="ELEVENLABS" sub="JARVIS speaks back" />
        </div>
      </div>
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
