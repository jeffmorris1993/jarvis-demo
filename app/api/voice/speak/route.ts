import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ElevenLabs TTS. POST { text } -> streams back an mp3 (audio/mpeg) so the
 * browser can pipe it straight into an <audio> element. We proxy the upstream
 * stream rather than buffering so playback can start as bytes arrive.
 */
export async function POST(request: Request) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!apiKey || !voiceId) {
    return NextResponse.json(
      { error: "ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID not configured" },
      { status: 500 },
    );
  }

  let text = "";
  try {
    const body = await request.json();
    text = typeof body?.text === "string" ? body.text.trim() : "";
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  if (!text) {
    return NextResponse.json({ error: "missing text" }, { status: 400 });
  }

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream?output_format=mp3_44100_128`;

  try {
    const el = await fetch(url, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: "eleven_turbo_v2_5",
        voice_settings: { stability: 0.4, similarity_boost: 0.8 },
      }),
    });

    if (!el.ok || !el.body) {
      const detail = await el.text().catch(() => "");
      return NextResponse.json(
        { error: "elevenlabs request failed", detail },
        { status: 502 },
      );
    }

    return new Response(el.body, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: "tts error", detail: String(err) },
      { status: 502 },
    );
  }
}
