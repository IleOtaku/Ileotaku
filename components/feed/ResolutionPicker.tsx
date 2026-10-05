"use client";

import { IMAGE_RESOLUTION_TIERS, VIDEO_RESOLUTION_TIERS } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

type ImageRes = NonNullable<CreatorPost["imageResolution"]>;
type VideoRes = NonNullable<CreatorPost["videoResolution"]>;

const IMAGE_LABELS: Record<ImageRes, string> = {
  standard: "Standard",
  hd: "HD",
  "2k": "2K",
  "4k": "4K",
};

const VIDEO_LABELS: Record<VideoRes, string> = {
  "480p": "480p",
  "720p": "720p",
  "1080p": "1080p",
  "2k": "2K",
  "4k": "4K",
};

/** Discriminated on `kind` so a caller passing kind="image" is required to pass an
 * ImageRes-typed value/onChange (and likewise for "video") — the two resolution spaces share no
 * tiers, so mixing them up is a real bug this type is meant to catch at compile time. */
export type ResolutionPickerProps =
  | { kind: "image"; value: ImageRes | undefined; onChange: (value: ImageRes) => void }
  | { kind: "video"; value: VideoRes | undefined; onChange: (value: VideoRes) => void };

/**
 * Resolution-tier picker shown in the composer's media row once a photo or video is attached.
 *
 * Master sprint Part A: every tier is free for everyone. This used to price each tier above the
 * base in coins (with a Platinum "Free" exemption) and the composer charged it via
 * chargeForResolution() before posting — the coin badges, the balance check, the Platinum
 * carve-out and the `isPlatinum` prop are all gone, since there is nothing left to exempt anyone
 * from.
 */
export default function ResolutionPicker(props: ResolutionPickerProps) {
  const { kind, value } = props;
  const tiers = kind === "image" ? IMAGE_RESOLUTION_TIERS : VIDEO_RESOLUTION_TIERS;
  const labels = kind === "image" ? IMAGE_LABELS : VIDEO_LABELS;

  function handleChange(tier: ImageRes | VideoRes) {
    if (props.kind === "image") props.onChange(tier as ImageRes);
    else props.onChange(tier as VideoRes);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-noto text-xs font-semibold text-muted">Resolution</span>
      <div className="flex flex-wrap gap-1.5">
        {(tiers as (ImageRes | VideoRes)[]).map((tier) => {
          const active = value === tier;
          return (
            <button
              key={tier}
              type="button"
              onClick={() => handleChange(tier)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1 font-noto text-xs transition-colors ${
                active
                  ? "border-clay bg-clay/15 text-clay2"
                  : "border-muted2 bg-bg3 text-muted hover:border-clay"
              }`}
            >
              {labels[tier as keyof typeof labels]}
              <span className="text-green2">Free</span>
            </button>
          );
        })}
      </div>
      <p className="font-noto text-[11px] text-muted">Every resolution is free — post at the quality you want.</p>
    </div>
  );
}
