"use client";

import { Fragment } from "react";
import { useRouter } from "next/navigation";
import { getUserByHandle } from "@/lib/firestore";
import { getUserProfileUrl } from "@/lib/utils";

// Captures @mentions, #hashtags, http(s) URLs, and WhatsApp-style *bold*/_italic_ runs in one pass
// so a single text.split() interleaves every kind of token with the plain-text runs between them,
// in original order. Beta feedback: "What are the shortcuts for bold messages, italic, etc for pc
// users, so i can say *bold* and it turns bold text _hi_ and it's italic." The marker characters
// themselves are stripped when rendered (see the strip-and-wrap branches below); a lone `*`/`_`
// with no closing partner just falls through untouched as plain text.
const URL_PART = String.raw`(?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d{2,5})?(?:\/[^\s<>]*)?`;
const TOKEN_PATTERN = new RegExp(`(@\\w+|#\\w+|${URL_PART}|\\*[^*\\n]+\\*|_[^_\\n]+_)`, "g");
const FIRST_URL_PATTERN = new RegExp(URL_PART);

/** Beta feedback: "...show the preview." The first http(s) URL in `text`, if any — used to decide
 * whether to render a LinkPreviewCard below a message/comment. */
export function extractFirstUrl(text: string): string | null {
  const match = text.match(FIRST_URL_PATTERN)?.[0]?.replace(/[),.!?;:]+$/, "");
  return match ? (match.startsWith("http") ? match : `https://${match}`) : null;
}

/** Beta feedback: "Links should be ... formatted to be shorter" — a real URL-shortening service
 * is out of scope here, but a long raw URL dominating a DM bubble is its own readability problem
 * this can solve directly: show a trimmed label while the `href` still points at the full URL. */
function shortenUrlLabel(url: string): string {
  if (url.length <= 42) return url;
  try {
    const { hostname, pathname } = new URL(url);
    const tail = pathname.length > 1 ? `${pathname.slice(0, 20)}…` : "";
    return `${hostname}${tail}`;
  } catch {
    return `${url.slice(0, 39)}…`;
  }
}

export interface MentionTextProps {
  text: string;
  className?: string;
}

/**
 * Renders plain message/comment text with any `@handle` tokens highlighted in plat purple and
 * made clickable, any `#hashtag` token highlighted in gold and linked to that tag's feed
 * (/feed/tag/[tag] — beta feedback: "add ... hashtags to feed"), and any `http(s)://` URL made
 * into a real clickable link (opened in a new tab, with a shortened label — see shortenUrlLabel)
 * — used everywhere free-text is shown back to a reader: DM threads (direct and group), series/
 * chapter comments, feed posts, and the reader's live chat. An @mention click looks the handle up
 * (getUserByHandle) and navigates to that account's profile; a handle that doesn't resolve to a
 * real account (typed freehand, or since renamed/deleted) is a silent no-op rather than a broken
 * link.
 */
export default function MentionText({ text, className }: MentionTextProps) {
  const router = useRouter();
  const parts = text.split(TOKEN_PATTERN);

  async function goToMention(handle: string) {
    const profile = await getUserByHandle(handle).catch(() => null);
    if (profile) router.push(getUserProfileUrl(profile));
  }

  return (
    <span className={className ? `whitespace-pre-wrap ${className}` : "whitespace-pre-wrap"}>
      {parts.map((part, i) => {
        if (part.startsWith("@") && part.length > 1) {
          return (
            <span
              key={i}
              role="link"
              tabIndex={0}
              onClick={() => goToMention(part.slice(1))}
              onKeyDown={(e) => {
                if (e.key === "Enter") goToMention(part.slice(1));
              }}
              className="cursor-pointer font-semibold text-plat hover:underline"
            >
              {part}
            </span>
          );
        }
        if (part.startsWith("#") && part.length > 1) {
          return (
            <span
              key={i}
              role="link"
              tabIndex={0}
              onClick={() => router.push(`/feed/tag/${part.slice(1).toLowerCase()}`)}
              onKeyDown={(e) => {
                if (e.key === "Enter") router.push(`/feed/tag/${part.slice(1).toLowerCase()}`);
              }}
              className="cursor-pointer font-semibold text-gold hover:underline"
            >
              {part}
            </span>
          );
        }
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
          return <strong key={i}>{part.slice(1, -1)}</strong>;
        }
        if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
          return <em key={i}>{part.slice(1, -1)}</em>;
        }
        if (new RegExp(`^${URL_PART}"use client";

import { Fragment } from "react";
import { useRouter } from "next/navigation";
import { getUserByHandle } from "@/lib/firestore";
import { getUserProfileUrl } from "@/lib/utils";

// Captures @mentions, #hashtags, http(s) URLs, and WhatsApp-style *bold*/_italic_ runs in one pass
// so a single text.split() interleaves every kind of token with the plain-text runs between them,
// in original order. Beta feedback: "What are the shortcuts for bold messages, italic, etc for pc
// users, so i can say *bold* and it turns bold text _hi_ and it's italic." The marker characters
// themselves are stripped when rendered (see the strip-and-wrap branches below); a lone `*`/`_`
// with no closing partner just falls through untouched as plain text.
const URL_PART = String.raw`(?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d{2,5})?(?:\/[^\s<>]*)?`;
const TOKEN_PATTERN = new RegExp(`(@\\w+|#\\w+|${URL_PART}|\\*[^*\\n]+\\*|_[^_\\n]+_)`, "g");
const FIRST_URL_PATTERN = new RegExp(URL_PART);

/** Beta feedback: "...show the preview." The first http(s) URL in `text`, if any — used to decide
 * whether to render a LinkPreviewCard below a message/comment. */
export function extractFirstUrl(text: string): string | null {
  const match = text.match(FIRST_URL_PATTERN)?.[0]?.replace(/[),.!?;:]+$/, "");
  return match ? (match.startsWith("http") ? match : `https://${match}`) : null;
}

/** Beta feedback: "Links should be ... formatted to be shorter" — a real URL-shortening service
 * is out of scope here, but a long raw URL dominating a DM bubble is its own readability problem
 * this can solve directly: show a trimmed label while the `href` still points at the full URL. */
function shortenUrlLabel(url: string): string {
  if (url.length <= 42) return url;
  try {
    const { hostname, pathname } = new URL(url);
    const tail = pathname.length > 1 ? `${pathname.slice(0, 20)}…` : "";
    return `${hostname}${tail}`;
  } catch {
    return `${url.slice(0, 39)}…`;
  }
}

export interface MentionTextProps {
  text: string;
  className?: string;
}

/**
 * Renders plain message/comment text with any `@handle` tokens highlighted in plat purple and
 * made clickable, any `#hashtag` token highlighted in gold and linked to that tag's feed
 * (/feed/tag/[tag] — beta feedback: "add ... hashtags to feed"), and any `http(s)://` URL made
 * into a real clickable link (opened in a new tab, with a shortened label — see shortenUrlLabel)
 * — used everywhere free-text is shown back to a reader: DM threads (direct and group), series/
 * chapter comments, feed posts, and the reader's live chat. An @mention click looks the handle up
 * (getUserByHandle) and navigates to that account's profile; a handle that doesn't resolve to a
 * real account (typed freehand, or since renamed/deleted) is a silent no-op rather than a broken
 * link.
 */
export default function MentionText({ text, className }: MentionTextProps) {
  const router = useRouter();
  const parts = text.split(TOKEN_PATTERN);

  async function goToMention(handle: string) {
    const profile = await getUserByHandle(handle).catch(() => null);
    if (profile) router.push(getUserProfileUrl(profile));
  }

  return (
    <span className={className ? `whitespace-pre-wrap ${className}` : "whitespace-pre-wrap"}>
      {parts.map((part, i) => {
        if (part.startsWith("@") && part.length > 1) {
          return (
            <span
              key={i}
              role="link"
              tabIndex={0}
              onClick={() => goToMention(part.slice(1))}
              onKeyDown={(e) => {
                if (e.key === "Enter") goToMention(part.slice(1));
              }}
              className="cursor-pointer font-semibold text-plat hover:underline"
            >
              {part}
            </span>
          );
        }
        if (part.startsWith("#") && part.length > 1) {
          return (
            <span
              key={i}
              role="link"
              tabIndex={0}
              onClick={() => router.push(`/feed/tag/${part.slice(1).toLowerCase()}`)}
              onKeyDown={(e) => {
                if (e.key === "Enter") router.push(`/feed/tag/${part.slice(1).toLowerCase()}`);
              }}
              className="cursor-pointer font-semibold text-gold hover:underline"
            >
              {part}
            </span>
          );
        }
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
          return <strong key={i}>{part.slice(1, -1)}</strong>;
        }
        if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
          return <em key={i}>{part.slice(1, -1)}</em>;
        }
        ).test(part)) {
          return (
            <a
              key={i}
              href={part.startsWith("http") ? part : `https://${part}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="font-semibold text-plat underline decoration-plat/40 underline-offset-2 hover:decoration-plat"
            >
              {shortenUrlLabel(part)}
            </a>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </span>
  );
}
