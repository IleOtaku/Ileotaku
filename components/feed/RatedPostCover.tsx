"use client";

import Link from "next/link";
import { EyeOff, ShieldAlert } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { loginHref } from "@/lib/authRedirect";
import {
  MATURITY_LABEL, postMaturity, postVisibility, visibilityMessage,
  type PostVisibility, type RatedPost,
} from "@/lib/contentRatings";

/** Whether the signed-in viewer may see a post (lib/contentRatings.ts postVisibility). */
export function usePostVisibility(post: RatedPost): PostVisibility {
  const user = useAuth((s) => s.user);
  const profile = useAuth((s) => s.profile);
  return postVisibility(post, { uid: user?.uid ?? null, profile });
}

/**
 * Shown in place of a post the viewer isn't allowed to see. The media is never loaded: only this
 * card renders. "full" fills a feed slide; "tile" fits a grid cell; "card" sits in a list.
 */
export default function RatedPostCover({
  post, visibility, variant,
}: { post: RatedPost; visibility: PostVisibility; variant: "full" | "tile" | "card" }) {
  const level = postMaturity(post);
  const { title, body } = visibilityMessage(visibility, level);
  const Icon = visibility === "removed" || visibility === "pending" ? EyeOff : ShieldAlert;

  if (variant === "tile") {
    return (
      <div className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-1 bg-bg3 p-2 text-center" data-rated-cover={visibility}>
        <Icon className="h-5 w-5 text-muted" aria-hidden />
        <span className="font-syne text-[11px] font-semibold text-text">{title}</span>
      </div>
    );
  }

  const action =
    visibility === "sign_in" ? { href: loginHref(typeof window === "undefined" ? "/feed" : window.location.pathname + window.location.search), label: "Sign in" }
    : visibility === "verify" ? { href: "/profile?tab=settings", label: "Age settings" }
    : null;

  const inner = (
    <div className="flex max-w-xs flex-col items-center gap-3 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10">
        <Icon className="h-7 w-7 text-white" aria-hidden />
      </span>
      <p className="font-syne text-base font-semibold text-white">{title}</p>
      <p className="font-noto text-sm text-white/75">{body}</p>
      {action && (
        <Link href={action.href} className="rounded-full bg-white px-4 py-2 font-syne text-sm font-semibold text-black" onClick={(e) => e.stopPropagation()}>
          {action.label}
        </Link>
      )}
    </div>
  );

  if (variant === "full") {
    return (
      <div
        data-feed-slide
        data-rated-cover={visibility}
        className="relative flex h-full min-h-0 w-full shrink-0 snap-start snap-always items-center justify-center overflow-hidden bg-[#060606] px-6 md:rounded-[27px]"
      >
        {inner}
      </div>
    );
  }
  return (
    <div data-rated-cover={visibility} className="flex min-h-[220px] items-center justify-center rounded-2xl border border-border bg-[#0d0d0d] p-6">
      {inner}
    </div>
  );
}

/** Small label for rated posts the viewer can see. */
export function MaturityTag({ post, className = "" }: { post: RatedPost; className?: string }) {
  const level = postMaturity(post);
  const pending = post.maturityReview === "pending";
  if (level === "general") return null;
  return (
    <span className={`inline-flex items-center rounded-full bg-black/60 px-2 py-0.5 font-syne text-[10px] font-semibold text-white ${className}`}>
      {MATURITY_LABEL[level]}{pending && level === "explicit" ? " · in review" : ""}
    </span>
  );
}
