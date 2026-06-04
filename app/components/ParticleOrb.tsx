"use client";

import { useEffect, useRef } from "react";

export type OrbState =
  | "idle"
  | "listening"
  | "processing"
  | "speaking"
  | "done"
  | "halted";

type Particle = { x: number; y: number; z: number; r: number; tw: number; sp: number };

const PARAMS: Record<OrbState, { spin: number; pulse: number; bright: number; churn: number }> = {
  idle: { spin: 0.0016, pulse: 0.014, bright: 0.82, churn: 0.1 },
  listening: { spin: 0.002, pulse: 0.06, bright: 1.0, churn: 0.16 },
  processing: { spin: 0.007, pulse: 0.022, bright: 1.1, churn: 0.34 },
  speaking: { spin: 0.0034, pulse: 0.04, bright: 1.04, churn: 0.22 },
  done: { spin: 0.0012, pulse: 0.01, bright: 0.78, churn: 0.06 },
  halted: { spin: 0.0008, pulse: 0.008, bright: 0.55, churn: 0.04 },
};

/* rotating spherical particle cloud with a hot core */
export function ParticleOrb({
  hsl = [188, 92, 62],
  state = "idle",
  size = 410,
}: {
  hsl?: [number, number, number];
  state?: OrbState;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particlesRef = useRef<Particle[] | null>(null);
  const stateRef = useRef(state);
  const hslRef = useRef(hsl);
  const rafRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    hslRef.current = hsl;
  }, [hsl]);

  if (!particlesRef.current) {
    const N = 560;
    const pts: Particle[] = [];
    for (let i = 0; i < N; i++) {
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const dir = [s * Math.cos(th), s * Math.sin(th), u];
      const rr = Math.pow(Math.random(), 0.6);
      pts.push({
        x: dir[0] * rr,
        y: dir[1] * rr,
        z: dir[2] * rr,
        r: rr,
        tw: 0.5 + Math.random() * 0.5,
        sp: 0.7 + Math.random() * 0.6,
      });
    }
    particlesRef.current = pts;
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);
    const cx = size / 2;
    const cy = size / 2;
    const baseR = size * 0.4;

    let ang = 0;
    let t = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function frame() {
      if (!ctx) return;
      t += 1;
      const st = stateRef.current;
      const p = PARAMS[st] || PARAMS.idle;
      let [h, s, l] = hslRef.current;
      if (st === "halted") {
        h = 4;
        s = 85;
        l = 60;
      }

      ang += reduce ? 0 : p.spin;
      const pulse = reduce ? 1 : 1 + p.pulse * Math.sin(t * 0.045);
      const R = baseR * pulse;

      ctx.clearRect(0, 0, size, size);

      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.35);
      halo.addColorStop(0, `hsla(${h},${s}%,96%,${0.95 * p.bright})`);
      halo.addColorStop(0.12, `hsla(${h},${s}%,80%,${0.55 * p.bright})`);
      halo.addColorStop(0.4, `hsla(${h},${s}%,${l}%,${0.18 * p.bright})`);
      halo.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.35, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalCompositeOperation = "lighter";
      const pts = particlesRef.current!;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const cb = Math.cos(ang * 0.35);
      const sb = Math.sin(ang * 0.35);
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const churn = reduce ? 0 : Math.sin(t * 0.02 + i) * 0.012 * p.churn * 8;
        const x = pt.x;
        const y = pt.y;
        const z = pt.z * (1 + churn);
        const x1 = x * ca - z * sa;
        const z1 = x * sa + z * ca;
        const y1 = y * cb - z1 * sb;
        const z2 = y * sb + z1 * cb;
        const persp = 1 / (1.7 - z2 * 0.7);
        const sx = cx + x1 * R * persp;
        const sy = cy + y1 * R * persp;
        const depth = (z2 + 1) / 2;
        const tw = reduce ? 1 : 0.7 + 0.3 * Math.sin(t * 0.08 * pt.tw + i);
        const a = (0.12 + 0.7 * depth) * p.bright * tw * (1 - pt.r * 0.25);
        const rad = (0.5 + 1.7 * depth) * pt.sp * persp;
        const ll = Math.min(92, l + depth * 30);
        ctx.fillStyle = `hsla(${h},${s}%,${ll}%,${a})`;
        ctx.beginPath();
        ctx.arc(sx, sy, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.22);
      core.addColorStop(0, `hsla(${h},40%,100%,${p.bright})`);
      core.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2);
      ctx.fill();

      rafRef.current = requestAnimationFrame(frame);
    }
    frame();
    return () => cancelAnimationFrame(rafRef.current);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{ width: size, height: size, display: "block" }}
    />
  );
}
