import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { identifyPostSound } from "@/lib/server/soundIdentify";
import { recognitionProvider, recognizeSong } from "@/lib/server/songRecognition";

export const dynamic = "force-dynamic";
// Fetching the audio, fingerprinting 90 s of it and asking the recognition service takes a few
// seconds; give it room.
export const maxDuration = 60;

/** Reads at most `maxBytes` of a response, so a huge or endless file can't exhaust memory. */
async function fetchBytes(url: string, maxBytes: number): Promise<Uint8Array> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(25_000) });
  if (!res.ok || !res.body) throw new HttpError(502, `Couldn't read the video's audio (${res.status}).`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel(); break; }
    chunks.push(value);
  }
  const out = new Uint8Array(Math.min(total, maxBytes));
  let at = 0;
  for (const c of chunks) { out.set(c.subarray(0, out.length - at), at); at += c.length; if (at >= out.length) break; }
  return out;
}

/**
 * POST { postId } → after publishing a video, its author asks the server to identify the sound:
 * file the video under the original sound if the audio already exists in the library, otherwise
 * name it after the released song it is (with Spotify), otherwise keep it as their original sound.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { postId?: unknown };
    if (typeof body.postId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.postId)) throw new HttpError(400, "Unknown post.");
    const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    if (!cloud) throw new HttpError(503, "Media isn't configured.");
    try {
      const outcome = await identifyPostSound(
        { db: adminDb(), cloud, fetchBytes, recognize: recognitionProvider() ? (clip) => recognizeSong(clip) : null },
        body.postId,
        caller.uid,
      );
      return NextResponse.json({ success: true, ...outcome }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 403) throw new HttpError(403, (error as Error).message);
      if (error instanceof HttpError) throw error;
      if (error instanceof Error && /WAV|audio/i.test(error.message)) throw new HttpError(422, "This video's audio couldn't be read.");
      throw error;
    }
  });
}
