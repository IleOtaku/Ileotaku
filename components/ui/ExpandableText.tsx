"use client";

import { useState } from "react";

/** A description clamped to a few lines with a Read more / Show less toggle. The toggle only
 * appears when the text is long enough to be clamped. */
export default function ExpandableText({
  text,
  className = "",
  moreLabel = "Read more",
  lessLabel = "Show less",
  minLengthToClamp = 220,
}: {
  text: string;
  className?: string;
  moreLabel?: string;
  lessLabel?: string;
  minLengthToClamp?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const clampable = text.length > minLengthToClamp || text.split("\n").length > 4;
  return (
    <div className="mt-4 max-w-2xl">
      <p className={`whitespace-pre-line font-noto text-sm leading-relaxed text-muted ${clampable && !expanded ? "line-clamp-4" : ""} ${className}`}>
        {text}
      </p>
      {clampable && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-2 font-noto text-xs font-semibold text-gold hover:underline"
        >
          {expanded ? lessLabel : moreLabel}
        </button>
      )}
    </div>
  );
}
