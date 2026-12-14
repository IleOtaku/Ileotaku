"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, ShieldCheck, Upload } from "lucide-react";
import { Toggle } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { adultCheckState } from "@/lib/agePolicy";
import { setShowExplicit, submitAdultId } from "@/lib/ageClient";

/**
 * Settings → Account: age and explicit content (lib/agePolicy.ts). The date of birth is locked
 * once given; explicit (R) works need an admin-checked ID photo plus this switch.
 */
export default function AgeSettingsSection() {
  const { user, profile } = useAuth();
  const [uploading, setUploading] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const state = adultCheckState(profile);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setUploading(0);
    try {
      await submitAdultId(file, setUploading);
      toast.success("Sent. An admin will check it, then delete the photo.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The upload failed. Try again.");
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function onToggle(value: boolean) {
    if (!user) return;
    setSaving(true);
    try {
      await setShowExplicit(user.uid, value);
    } catch {
      toast.error("Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const pick = (
    <>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading !== null} className="btn-ghost w-fit text-sm">
        {uploading !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        {uploading !== null ? `Uploading ${uploading}%` : "Verify with a photo of your ID"}
      </button>
    </>
  );

  return (
    <div className="flex flex-col gap-3 border-t border-bg4 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-noto text-sm text-muted">Date of birth</span>
        <span className="font-noto text-sm text-text">
          {state === "not_confirmed" ? "Not given yet" : "Confirmed and locked"}
        </span>
      </div>
      {state !== "not_confirmed" && (
        <p className="font-noto text-xs text-muted">
          It can&apos;t be changed here. If it&apos;s wrong, contact support and an admin will correct it.
        </p>
      )}

      {state === "too_young" && (
        <p className="font-noto text-xs text-muted">Explicit works are only for adults, so they stay hidden for you.</p>
      )}

      {(state === "can_apply" || state === "rejected" || state === "pending" || state === "verified") && (
        <div className="flex flex-col gap-2 rounded-xl border border-bg4 bg-bg3/40 p-3">
          <div className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
            <ShieldCheck className="h-4 w-4 text-gold" /> Explicit content (18+)
          </div>
          {state === "verified" ? (
            <Toggle
              checked={profile?.showExplicit === true}
              onChange={onToggle}
              disabled={saving}
              label="Show explicit works"
            />
          ) : state === "pending" ? (
            <p className="font-noto text-xs text-muted">Your ID is waiting for an admin to check it. We&apos;ll let you know.</p>
          ) : (
            <>
              <p className="font-noto text-xs text-muted">
                Explicit works are hidden until an admin checks a photo of your ID (passport, driver&apos;s licence,
                national ID or voter&apos;s card). Only admins can see it, and it&apos;s deleted as soon as they decide.
              </p>
              {state === "rejected" && profile?.adultVerification?.reason && (
                <p className="font-noto text-xs text-clay2">Last time: {profile.adultVerification.reason}</p>
              )}
              {pick}
            </>
          )}
        </div>
      )}
    </div>
  );
}
