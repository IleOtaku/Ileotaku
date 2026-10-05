import type { Metadata } from "next";
import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import JoinRedirectClient from "@/components/auth/JoinRedirectClient";

export const metadata: Metadata = {
  title: "Join ÍléOtaku",
};

/** Missing Features sprint, Part 15 — `/join?ref={code}` referral entry point: stashes the code
 * client-side (SignupForm reads it back once the new account actually finishes signing up — the
 * referral can't be applied before that account exists) and bounces straight to /auth/signup.
 * JoinRedirectClient's useSearchParams() needs a Suspense boundary for static export — Next bails
 * the whole build otherwise ("should be wrapped in a suspense boundary"). */
export default function JoinPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-clay" />
        </div>
      }
    >
      <JoinRedirectClient />
    </Suspense>
  );
}
