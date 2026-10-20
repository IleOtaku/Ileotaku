import { publishAndroidRelease, releaseFromWebhook, validExpoSignature } from "@/lib/server/appReleases";

export const runtime = "nodejs";
const MAX_BODY = 65_536;

export async function POST(request: Request) {
  const secret = process.env.EAS_BUILD_WEBHOOK_SECRET;
  if (!secret || secret.length < 16) return Response.json({ message: "Build publishing is not configured." }, { status: 503 });
  // Bound the streamed body too; Content-Length alone is untrusted.
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ message: "Missing payload." }, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); return Response.json({ message: "Payload too large." }, { status: 413 }); }
      chunks.push(value);
    }
  } catch { return Response.json({ message: "Invalid payload." }, { status: 400 }); }
  const body = Buffer.concat(chunks).toString("utf8");
  if (!validExpoSignature(body, request.headers.get("expo-signature"), secret)) return Response.json({ message: "Invalid signature." }, { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { return Response.json({ message: "Invalid JSON." }, { status: 400 }); }
  const release = releaseFromWebhook(payload);
  if (!release) return Response.json({ published: false });
  try {
    return Response.json({ published: await publishAndroidRelease(release) });
  } catch {
    // A non-success response tells EAS to retry; retain the previous release meanwhile.
    console.error("[app-build] Could not publish Android release.");
    return Response.json({ message: "Please retry publishing." }, { status: 503 });
  }
}
