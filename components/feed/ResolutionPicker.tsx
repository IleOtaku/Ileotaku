"use client";

import { LockKeyhole } from "lucide-react";
import { IMAGE_RESOLUTION_TIERS, VIDEO_RESOLUTION_TIERS } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

type ImageRes = NonNullable<CreatorPost["imageResolution"]>;
type VideoRes = NonNullable<CreatorPost["videoResolution"]>;
const IMAGE_LABELS: Record<ImageRes, string> = { standard: "Standard", hd: "HD", "2k": "2K", "4k": "4K" };
const VIDEO_LABELS: Record<VideoRes, string> = { "480p": "480p", "720p": "720p", "1080p": "1080p", "2k": "2K", "4k": "4K" };
const VIDEO_SHORT_EDGE: Record<VideoRes, number> = { "480p": 480, "720p": 720, "1080p": 1080, "2k": 1440, "4k": 2160 };

export type ResolutionPickerProps =
  | { kind: "image"; value: ImageRes | undefined; onChange: (value: ImageRes) => void; isPlatinum?: boolean }
  | { kind: "video"; value: VideoRes | undefined; onChange: (value: VideoRes) => void; isPlatinum?: boolean; sourceVideoShortEdge?: number };

/** Cloudinary can upscale photos. For videos we only deliver the source's actual
 * pixels or a downscaled variant; labelling 480p as 4K would be misleading. */
export default function ResolutionPicker(props: ResolutionPickerProps) {
  const { kind, value, isPlatinum } = props;
  const tiers = kind === "image" ? IMAGE_RESOLUTION_TIERS : VIDEO_RESOLUTION_TIERS;
  const labels: Record<string, string> = kind === "image" ? IMAGE_LABELS : VIDEO_LABELS;
  function handleChange(tier: ImageRes | VideoRes) {
    if (props.kind === "image") props.onChange(tier as ImageRes);
    else props.onChange(tier as VideoRes);
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-noto text-xs font-semibold text-muted">Delivery quality</span>
      <div className="flex flex-wrap gap-1.5">
        {(tiers as (ImageRes | VideoRes)[]).map(tier => {
          const premium = tier === "2k" || tier === "4k";
          const sourceTooSmall = kind === "video" && tier !== "480p" &&
            (!props.sourceVideoShortEdge || props.sourceVideoShortEdge < VIDEO_SHORT_EDGE[tier as VideoRes] * 0.92);
          const locked = premium && !isPlatinum;
          const disabled = locked || sourceTooSmall;
          return (
            <button key={tier} type="button" disabled={disabled} onClick={() => handleChange(tier)}
              title={locked ? "Platinum membership required" : sourceTooSmall ? "This exceeds the uploaded video's native resolution; video AI upscaling is not available." : "Deliver at this resolution"}
              aria-label={`${labels[tier]} ${locked ? "Platinum" : sourceTooSmall ? "unavailable for this source" : "quality"}`}
              className={`flex items-center gap-1 rounded-full border px-3 py-1.5 font-noto text-xs transition-colors ${value === tier ? "border-clay bg-clay/15 text-clay2" : "border-muted2 bg-bg3 text-muted hover:border-clay"} disabled:cursor-not-allowed disabled:opacity-50`}>
              {labels[tier]} {locked ? <LockKeyhole className="h-3 w-3"/> : premium ? <span className="text-gold">Platinum</span> : <span className="text-green2">Free</span>}
            </button>
          );
        })}
      </div>
      <p className="font-noto text-[11px] leading-relaxed text-muted">
        {kind === "video" ? "Video cannot gain missing detail. Select only a resolution present in the original upload; higher native delivery tiers require Platinum." : "Photos can be enhanced with Cloudinary upscaling; 2K and 4K require Platinum. Enhancement may improve appearance, not restore lost detail."}
      </p>
    </div>
  );
}
