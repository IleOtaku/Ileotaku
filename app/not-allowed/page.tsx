import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export const metadata: Metadata = {
  title: "Restricted Content",
  robots: { index: false, follow: false },
};

/** Missing Features sprint, Part 18 — the age gate's redirect target for a signed-in-but-under-18
 * (or not ID-verified, or explicit content switched off) reader hitting an R-rated series page directly. */
export default function NotAllowedPage() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <ShieldAlert className="h-12 w-12 text-clay2" />
      <h1 className="font-cinzel text-2xl text-gold">Restricted Content</h1>
      <p className="font-noto text-sm text-muted">This content is for readers 18 and over.</p>
      <p className="font-noto text-xs text-muted">
        If you&apos;re 18 or over, verify your age with a photo of your ID in{" "}
        <Link href="/profile?tab=settings" className="text-gold hover:underline">
          Settings
        </Link>
        , then turn on explicit content there. An admin checks the photo and deletes it straight away.
      </p>
      <Link href="/reader" className="btn-primary mt-2">
        Back to Browse
      </Link>
    </div>
  );
}
