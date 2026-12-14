import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { guardRate } from "@/lib/server/antiCheat";
import { assertCanUploadTo, parseFolder, signUpload } from "@/lib/server/uploadGrant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A signed, folder-scoped Cloudinary upload grant for the signed-in user (lib/server/uploadGrant.ts). */
export async function POST(request: Request) {
  return handle(async () => {
    const { uid, profile } = await authenticate(request);
    if (profile.isBanned === true) throw new HttpError(403, "Account is restricted.");
    await guardRate(uid, "upload", "cloudinary/sign");
    const body = (await request.json().catch(() => ({}))) as { folder?: unknown; resourceType?: unknown };
    const { folder, resource, scope } = parseFolder(body.folder, body.resourceType);
    await assertCanUploadTo(adminDb(), uid, profile.isAdmin === true, scope);
    const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const key = process.env.CLOUDINARY_API_KEY;
    const secret = process.env.CLOUDINARY_API_SECRET;
    if (!cloud || !key || !secret || !/^[a-zA-Z0-9_-]+$/.test(cloud))
      throw new HttpError(503, "Uploads aren't configured yet. Please try again later.");
    const grant = signUpload(folder, resource, { cloud, key, secret }, process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET);
    return Response.json(grant, { headers: { "Cache-Control": "private, no-store" } });
  });
}
