"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { useUiText } from "@/lib/uiCopy";
import FeedbackModal, { BETA_FEEDBACK_CUTOFF } from "@/components/feedback/FeedbackModal";
import BugReportModal from "./BugReportModal";

const EXPLORE_LINKS = [
  { label: "Browse Manga", href: "/reader" },
  { label: "Explore", href: "/explore" },
  { label: "New Releases", href: "/explore#new-releases" },
  { label: "Pricing", href: "/pricing" },
  // Beta feedback (PART 9) asked for this under a "Community" column — the footer's grid is a
  // fixed 4 columns (brand + 3 link lists) with none currently named that, so a 5th column would
  // break the layout; Explore is the closest existing fit for a store other users' content lives
  // in.
  { label: "Sticker Store", href: "/stickers" },
];

const CREATOR_LINKS = [
  { label: "Become a Creator", href: "/creator" },
  { label: "Creator Dashboard", href: "/creator" },
  { label: "Submission Guidelines", href: "/creator" },
  { label: "Payouts", href: "/creator" },
];

// Missing Features sprint, Part 17 — `key` (when present) maps to messages/{en,fr}.json's
// `footer.*`; the two links with no French copy yet just fall back to their English label.
const COMPANY_LINKS = [
  { label: "About", key: "about", href: "/about" },
  { label: "Help Center", key: "help", href: "/help" },
  { label: "Contact", key: "contact", href: "/contact" },
  { label: "Privacy Policy", key: "privacy", href: "/privacy" },
  { label: "Terms of Service", key: "terms", href: "/terms" },
  { label: "Creator Agreement", href: "/creator-agreement" },
  { label: "Cookie Policy", href: "/cookies" },
] as const;

/** Four-column site footer: brand + tagline, then Explore / Creators / Company link columns. */
export default function Footer() {
  const t = useTranslations("footer");
  const ui = useUiText();
  const [bugModalOpen, setBugModalOpen] = useState(false);

  // Beta feedback: "Remove floating feedback button, add to footer" — this used to be
  // BetaFeedback.tsx's own floating pill (draggable on mobile, visible on every page). A footer
  // link only ever shows on pages that render the footer at all (SiteChrome's immersive routes —
  // /messages, /feed, /reader, etc. — never did), which is the accepted tradeoff of moving it here.
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const feedbackWindowOpen = new Date() <= BETA_FEEDBACK_CUTOFF;

  return (
    <footer className="border-t border-bg4 bg-bg2">
      <div className="kente-bar" />
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-10 px-4 py-12 sm:px-6 md:grid-cols-4">
        <div className="col-span-2 md:col-span-1">
          <Link href="/" className="inline-flex items-center gap-2 whitespace-nowrap font-cinzel text-lg font-bold text-gold lg:text-xl">
            <Image src="/icons/icon-32.png" alt="ÍléOtaku" width={28} height={28} className="h-6 w-6 rounded-md md:h-7 md:w-7" />
            Ílé<span className="text-clay">Otaku</span>
          </Link>
          <p className="mt-3 max-w-xs font-noto text-sm text-muted">
            Born from the Motherland — Africa&apos;s home for manga and comics, in every language,
            for every reader.
          </p>
          <Link href="/download-app" className="btn-primary mt-5 text-sm">
            <Download className="h-4 w-4" /> Download app
          </Link>
        </div>

        <div>
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">{ui("Explore")}</h3>
          <ul className="flex flex-col gap-2">
            {EXPLORE_LINKS.map((link) => (
              <li key={link.label}>
                <Link
                  href={link.href}
                  className="font-noto text-sm text-muted transition-colors hover:text-gold"
                >
                  {ui(link.label)}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">{ui("Creators")}</h3>
          <ul className="flex flex-col gap-2">
            {CREATOR_LINKS.map((link) => (
              <li key={link.label}>
                <Link
                  href={link.href}
                  className="font-noto text-sm text-muted transition-colors hover:text-gold"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">{ui("Company")}</h3>
          <ul className="flex flex-col gap-2">
            {COMPANY_LINKS.map((link) => (
              <li key={link.label}>
                <Link
                  href={link.href}
                  className="font-noto text-sm text-muted transition-colors hover:text-gold"
                >
                  {"key" in link ? t(link.key) : ui(link.label)}
                </Link>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => setBugModalOpen(true)}
                className="font-noto text-sm text-muted transition-colors hover:text-gold"
              >
                {ui("Report a Bug")}
              </button>
            </li>
            {feedbackWindowOpen && (
              <li>
                <button
                  type="button"
                  onClick={() => setFeedbackOpen(true)}
                  className="text-left font-noto text-sm text-muted/60 transition-colors hover:text-muted"
                >
                  {ui("Send Feedback")}
                </button>
              </li>
            )}
          </ul>
        </div>
      </div>

      <BugReportModal open={bugModalOpen} onClose={() => setBugModalOpen(false)} />

      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

      <div className="border-t border-bg4 px-4 py-4 text-center font-noto text-xs text-muted sm:px-6">
        <p>© {new Date().getFullYear()} ÍléOtaku. {t("rights")}</p>
        <p className="mt-1 font-medium text-gold/90">ÍléOtaku is a project of Console Villa, owned by Isaac Gold (Zamyilton).</p>
        <p className="mt-1">
          Every story on ÍléOtaku is published by{" "}
          <Link href="/creator" className="transition-colors hover:text-gold">
            {ui("our creators")}
          </Link>
          .
        </p>
      </div>
    </footer>
  );
}

