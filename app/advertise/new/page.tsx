"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { loginHref } from "@/lib/authRedirect";
import CampaignEditor from "@/components/advertise/CampaignEditor";
import { Spinner } from "@/components/ui";

export default function NewCampaignPage() {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex justify-center p-16"><Spinner /></div>;
  if (!user) return <p className="p-10 text-center font-noto text-sm text-muted">Please <Link href={loginHref("/advertise/new")} className="text-clay2 underline">sign in</Link> to create a campaign.</p>;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8">
      <Link href="/advertise" className="mb-4 inline-flex items-center gap-1 font-noto text-sm text-muted hover:text-text"><ArrowLeft className="h-4 w-4" /> Ads</Link>
      <h1 className="mb-6 font-cinzel text-2xl text-ivory">New campaign</h1>
      <CampaignEditor />
    </div>
  );
}
