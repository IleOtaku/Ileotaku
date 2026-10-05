"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

export const REFERRAL_STORAGE_KEY = "ileotaku_referral_code";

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
    router.replace("/auth/signup");
  }, [searchParams, router]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-clay" />
    </div>
  );
}
