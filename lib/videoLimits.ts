/**
 * Video length and size limits for every place users upload video, in one table, so storage
 * stays predictable. Checked against the file's real duration BEFORE any bytes are uploaded.
 *
 * Feed posts get the most room; DMs and stories are short-form. Platinum and Oba get longer
 * limits (Oba includes Platinum). Story lengths match what stories always allowed.
 */
import { MEMBERSHIP_LIMITS, hasPlatinumPerks, obaActiveNow } from "./oba";

export type VideoSurface = "feed" | "dm" | "story";
export type VideoTier = "free" | "platinum" | "oba";

export interface VideoLimit {
  /** Longest allowed video, in seconds. */
  maxSeconds: number;
  /** Largest allowed file, in bytes. */
  maxBytes: number;
}

const MB = 1024 * 1024;

export const VIDEO_LIMITS: Record<VideoSurface, Record<VideoTier, VideoLimit>> = {
  feed: {
    free: { maxSeconds: 180, maxBytes: 100 * MB },
    platinum: { maxSeconds: 300, maxBytes: 100 * MB },
    oba: { maxSeconds: 600, maxBytes: 100 * MB },
  },
  dm: {
    free: { maxSeconds: 60, maxBytes: 50 * MB },
    platinum: { maxSeconds: 180, maxBytes: 50 * MB },
    oba: { maxSeconds: 300, maxBytes: 50 * MB },
  },
  story: {
    // Same as the membership perks advertised on the pricing and members pages.
    free: { maxSeconds: MEMBERSHIP_LIMITS.free.storySeconds, maxBytes: 50 * MB },
    platinum: { maxSeconds: MEMBERSHIP_LIMITS.platinum.storySeconds, maxBytes: 50 * MB },
    oba: { maxSeconds: MEMBERSHIP_LIMITS.oba.storySeconds, maxBytes: 50 * MB },
  },
};

const SURFACE_NAME: Record<VideoSurface, string> = { feed: "Feed videos", dm: "Videos in messages", story: "Story videos" };

/** The tier whose limits apply to this account (Oba > Platinum, including a roulette pass > free). */
export function videoTier(
  profile: { obaUntil?: unknown; isPlatinum?: unknown; platinumPassUntil?: unknown } | null | undefined,
  now = Date.now(),
): VideoTier {
  if (obaActiveNow(profile, now)) return "oba";
  return hasPlatinumPerks(profile, now) ? "platinum" : "free";
}

export function videoLimitFor(surface: VideoSurface, tier: VideoTier): VideoLimit {
  return VIDEO_LIMITS[surface][tier];
}

/** 45 → "45 sec", 180 → "3 min", 90 → "1.5 min". */
export function formatLimitSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = seconds / 60;
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
}

/** Short hint for upload buttons, e.g. "Up to 3 min · 100 MB". */
export function limitHint(limit: VideoLimit): string {
  return `Up to ${formatLimitSeconds(limit.maxSeconds)} · ${Math.round(limit.maxBytes / MB)} MB`;
}

/** What longer limits the higher tiers get, for the error message ("" for Oba). */
function upgradeNote(surface: VideoSurface, tier: VideoTier): string {
  const { platinum, oba } = VIDEO_LIMITS[surface];
  if (tier === "free") return ` Platinum allows ${formatLimitSeconds(platinum.maxSeconds)}, Oba ${formatLimitSeconds(oba.maxSeconds)}.`;
  if (tier === "platinum") return ` Oba allows ${formatLimitSeconds(oba.maxSeconds)}.`;
  return "";
}

/**
 * Null when the video fits; otherwise a message saying what the limit is. `duration` may be
 * 0/unknown (a format the browser can't read): then only the size limit applies.
 */
export function videoLimitError(
  surface: VideoSurface, tier: VideoTier, file: { size: number }, duration: number,
): string | null {
  const limit = videoLimitFor(surface, tier);
  if (file.size > limit.maxBytes) {
    return `${SURFACE_NAME[surface]} must be under ${Math.round(limit.maxBytes / MB)} MB. Try a shorter clip or a lower resolution.`;
  }
  // Allow a second of slack for containers that round up (a 3:00 export can read 180.4s).
  if (Number.isFinite(duration) && duration > limit.maxSeconds + 1) {
    return `${SURFACE_NAME[surface]} can be up to ${formatLimitSeconds(limit.maxSeconds)} long; this one is ${formatLimitSeconds(Math.round(duration))}. Trim it first.${upgradeNote(surface, tier)}`;
  }
  return null;
}

export interface VideoProbe {
  /** Seconds; 0 when the browser couldn't read it. */
  duration: number;
  width: number;
  height: number;
}

/**
 * Reads a video file's real duration and size in the browser without uploading it. WebM files
 * recorded in the browser often report an infinite duration until you seek to the end, so that
 * case seeks once to get the real value.
 */
export function probeVideoFile(file: Blob, timeoutMs = 15_000): Promise<VideoProbe> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (duration: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const result = {
        duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
      };
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(result);
    };
    const timer = setTimeout(() => finish(Number.isFinite(video.duration) ? video.duration : 0), timeoutMs);
    video.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(video.duration)) return finish(video.duration);
      video.addEventListener("durationchange", () => {
        if (Number.isFinite(video.duration)) finish(video.duration);
      });
      video.currentTime = 1e101;
    });
    video.addEventListener("error", () => finish(0));
    video.src = url;
  });
}

/** Probe + check in one step: the probe, or a thrown Error explaining the limit. */
export async function assertVideoWithinLimit(
  surface: VideoSurface, tier: VideoTier, file: File | Blob,
): Promise<VideoProbe> {
  const sizeOnly = videoLimitError(surface, tier, file, 0);
  if (sizeOnly) throw new Error(sizeOnly);
  const probe = await probeVideoFile(file);
  const error = videoLimitError(surface, tier, file, probe.duration);
  if (error) throw new Error(error);
  return probe;
}
