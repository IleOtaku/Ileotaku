"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

import { REFERRAL_STORAGE_KEY } from "@/lib/referrals";

/** Stashes `?ref=` into localStorage (surviving the redirect, and the signup form itself doesn't
 * need to be the page that first saw the query param) then sends the visitor straight to signup. */
export default function JoinRedirectClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const ref = searchParams.get("ref");
    if (ref) {
      try {
        localStorage.setItem(REFERRAL_STORAGE_KEY, ref);
      } catch {
        // Private browsing / storage disabled — the referral just won't be credited, signup still works.
      }
    }
    const next = ref && /^[A-Za-z0-9_-]{3,40}$/.test(ref)
      ? `/auth/signup?ref=${encodeURIComponent(ref)}`
      : "/auth/signup";
    router.replace(next);
  }, [searchParams, router]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-clay" />
    </div>
  );
}
