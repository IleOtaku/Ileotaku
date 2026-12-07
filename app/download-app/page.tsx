import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowDownToLine, ArrowUpRight, Check, Smartphone } from "lucide-react";
import { getAndroidRelease } from "@/lib/server/appReleases";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Download the Android app",
  description: "Download the latest ÍléOtaku Android app directly. Your stories, conversations and community, in your pocket.",
};

export default async function DownloadAppPage() {
  const release = await getAndroidRelease().catch(() => null);
  return (
    <main className="relative overflow-hidden px-5 py-16 sm:px-8 sm:py-24">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(ellipse at 80% 15%, #d4a84318, transparent 50%), radial-gradient(ellipse at 5% 60%, #9b6ee51a, transparent 50%)" }} />
      <div className="relative mx-auto max-w-5xl">
        <section className="grid items-center gap-12 md:grid-cols-[1.2fr_1fr]">
          <div>
            <p className="font-syne text-xs font-bold uppercase tracking-[0.25em] text-gold">ÍléOtaku for Android</p>
            <h1 className="mt-4 font-cinzel text-4xl leading-tight text-text sm:text-5xl">A whole world.<br /><span className="text-gold">In your pocket.</span></h1>
            <p className="mt-5 max-w-md text-base leading-relaxed text-muted">Your next chapter. Your people. Your ÍléOtaku. Take the stories and conversations you love with you.</p>
            <div className="mt-8">
              {release ? <a href="/api/app/download" className="btn-primary min-h-12 px-6"><ArrowDownToLine className="h-5 w-5" /> Download Android app</a> : <p role="status" className="max-w-md rounded-2xl border border-gold/25 bg-gold/5 p-4 text-sm text-text">The Android download is being prepared. Check back here shortly.</p>}
              <p className="mt-3 text-xs text-muted">{release ? `Version ${release.version} · Build ${release.versionCode} · APK` : "The latest successful build appears here automatically."}</p>
            </div>
            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
              {["Same account", "Your chats and library", "Free to download"].map(label => <span key={label} className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-gold" />{label}</span>)}
            </div>
          </div>
          <div aria-hidden="true" className="relative mx-auto flex aspect-[4/5] w-full max-w-xs items-center justify-center rounded-[3rem] border border-gold/20 bg-gradient-to-b from-bg2 to-bg shadow-[0_20px_100px_#9b6ee515]">
            <div className="absolute top-4 h-1 w-14 rounded-full bg-gold/20" />
            <div className="w-full px-8 text-center">
              {/* The same artwork as the favicon and app icon (public/icons, generated from public/icon.png). */}
              <Image src="/icons/icon-512.png" alt="" width={192} height={192} priority className="mx-auto h-40 w-40 object-contain drop-shadow-[0_10px_40px_#d4a84330]" />
              <p className="mt-6 font-cinzel text-2xl tracking-wider text-gold">ÍléOtaku</p>
              <p className="mt-3 text-[10px] uppercase tracking-[.3em] text-muted">Stories awaken here</p>
            </div>
            <Smartphone className="absolute bottom-5 h-4 w-4 text-gold/40" />
          </div>
        </section>
        <section className="mt-16 border-t border-bg4 pt-10">
          <h2 className="font-syne text-xl font-semibold text-text">Three taps to your next chapter</h2>
          <ol className="mt-6 grid gap-6 sm:grid-cols-3">
            {[
              ["Download", "Open this page on your Android phone and tap Download Android app."],
              ["Install", "Open the APK. If Android asks, allow this browser to install the app, then tap Install."],
              ["Make yourself at home", "Sign in with your existing account. For updates, download the latest APK here and install it over your current app."],
            ].map(([title, copy], index) => <li key={title}><span className="text-xs font-bold text-gold">0{index + 1}</span><h3 className="mt-2 font-syne font-semibold text-text">{title}</h3><p className="mt-2 text-sm leading-relaxed text-muted">{copy}</p></li>)}
          </ol>
          <p className="mt-8 text-sm text-muted">Using an iPhone or iPad? <Link href="/reader" className="inline-flex items-center gap-1 text-gold hover:underline">Read on the web <ArrowUpRight className="h-3.5 w-3.5" /></Link></p>
        </section>
      </div>
    </main>
  );
}
