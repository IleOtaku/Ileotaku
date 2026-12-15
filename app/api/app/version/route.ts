import { ANDROID_MIN_VERSION_CODE, getAndroidRelease } from "@/lib/server/appReleases";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The newest Android build on ileotaku.com and the oldest one the server still supports. The app
 * asks on open so people who installed the APK from the website hear about updates; it builds the
 * download link itself, so nothing here can send it anywhere else.
 */
export async function GET() {
  try {
    const release = await getAndroidRelease();
    return Response.json({
      android: {
        latest: release ? { version: release.version, versionCode: release.versionCode } : null,
        // Never demand more than the build people can actually download.
        minimumVersionCode: release ? Math.min(ANDROID_MIN_VERSION_CODE, release.versionCode) : ANDROID_MIN_VERSION_CODE,
      },
    }, { headers: { "Cache-Control": "public, max-age=300, s-maxage=300" } });
  } catch {
    return Response.json({ message: "Version check is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
