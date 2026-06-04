import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Deepgram STT. The browser POSTs the raw recorded audio (e.g. audio/webm)
 * as the request body. We forward the bytes straight to Deepgram's
 * pre-recorded endpoint and return the best transcript + confidence.
 */
export async function POST(request: Request) {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPGRAM_API_KEY not configured" },
      { status: 500 },
    );
  }

  const contentType = request.headers.get("content-type") || "audio/webm";
  const audio = await request.arrayBuffer();
  if (!audio.byteLength) {
    return NextResponse.json({ error: "empty audio body" }, { status: 400 });
  }

  // nova-3 + smart formatting + punctuation. Tweak query params as needed.
  const dgUrl =
    "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true";

  try {
    const dg = await fetch(dgUrl, {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": contentType,
      },
      body: audio,
    });

    if (!dg.ok) {
      const detail = await dg.text();
      return NextResponse.json(
        { error: "deepgram request failed", detail },
        { status: 502 },
      );
    }

    const json = await dg.json();
    const alt = json?.results?.channels?.[0]?.alternatives?.[0];
    const transcript: string = alt?.transcript ?? "";
    const confidence: number = alt?.confidence ?? 0;

    return NextResponse.json({ transcript, confidence });
  } catch (err) {
    return NextResponse.json(
      { error: "transcription error", detail: String(err) },
      { status: 502 },
    );
  }
}
