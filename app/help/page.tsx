import type { Metadata } from "next";
import Link from "next/link";
import OnboardingReplayButton from "@/components/onboarding/OnboardingReplayButton";
import { Mail } from "lucide-react";
import { SectionEyebrow } from "@/components/ui";

export const metadata: Metadata = {
  title: "Help Center",
};

const FAQS = [
  { q: "How do I edit clips or import from CapCut, Alight Motion, or After Effects?", a: "Choose Create → Video in the feed, then Import clips. Import the finished MP4, MOV, or WebM from your editing app; project files must be exported first. Clip Studio trims, joins and reorders up to 8 clips, changes speed, adds text and filters, and lets you choose a cover. Edited exports are limited to 3 minutes and up to 1080p. Single unedited clips retain their original quality." },
  { q: "What do I need for creator verification?", a: "A free creator or publisher account at least 7 days old, verified email, a complete profile (name, username, photo, and bio of at least 30 characters), good account standing, and either one approved published work or three public media posts. Apply from Profile → Settings with links to original work, a 100-character explanation, and confirmation of publishing rights. There is no follower minimum or verification fee. After rejection, you can reapply in 7 days." },

  {
    q: "How do I unlock a chapter with coins?",
    a: "The first five chapters of every series are free. If a later chapter is priced by its creator, you'll see a price overlay — tap Unlock to spend coins (buy them on the Pricing page; they're added as soon as Paystack confirms). Unlocks are permanent, and the creator keeps 70% of what you paid (after VAT and payment fees). Platinum members get 300 chapter credits a month to unlock with instead of coins.",
  },
  {
    q: "What does Platinum include?",
    a: "Zero ads, 300 chapter credits every month, offline downloads, HD image quality, 5 reading themes, early access to new chapters, a custom profile tagline, and a Platinum badge across the app. See the Pricing page for the full comparison.",
  },
  {
    q: "How do I become a creator and publish my own series?",
    a: "Visit the Creator Studio from the Navbar, activate your creator account, then use Upload New Work to submit a title for review. Our editorial team typically reviews submissions within 5-7 business days.",
  },
  {
    q: "How do creator earnings and payouts work?",
    a: "Once monetisation is on, you earn from chapter unlocks, gifts, tips and Platinum readers. Each earning is held for 31 days, then paid monthly to your verified Nigerian bank account once you have ₦1,000 or more. Track everything in Creator Studio → Payout.",
  },
  {
    q: "When can I start charging for chapters or receiving gifts and tips?",
    a: "Publishing is free for everyone, and your work is free to read until monetisation is on. You can turn it on in Creator Studio once you have an approved creator badge (free, apply in Settings), an account at least 30 days old, 100 followers, and 100 different people who have read, watched or finished your work.",
  },
  {
    q: "How do gifts work?",
    a: "Tap the gold gift button on a post, in the comments, on a creator's profile or work page, or in a chat. Gifts run from 500 coins (a Kola Nut) to 250,000 coins (the Oba's Throne), each with its own animation that everyone watching sees. Small gifts can be sent as combos (×5, ×10, ×99), you can add a note, and you can send as a secret admirer. Only creators with monetisation on can receive gifts. They keep 80% of the gift's value after VAT and payment fees. Every gift you send raises your gifter level, which shows beside your name.",
  },
  {
    q: "What is Oba?",
    a: "Oba is the membership above Platinum. You get everything in Platinum, 1,000 chapter credits a month instead of 300, longer stories and voice notes, every premium profile cover, and presence: an animated name, an aura around your picture everywhere it shows, the Oba crown, your own entrance when people open your profile, and an arrival banner when you drop into a post's live comments. Pick your effects in the members hub. Oba is ₦7,500 a month or ₦75,000 a year, or the same in coins.",
  },
  {
    q: "Where do I see my membership and perks?",
    a: "Platinum and Oba members have a members hub (Members in the top bar). It shows how long your membership runs, your chapter credits left this month, and every perk with a link to use it.",
  },
  {
    q: "How do I buy coins?",
    a: "Go to Pricing and choose a coin package under Buy Coins. Coins are used to unlock chapters, send gifts and tips to creators, boost feed posts, and buy profile styles. Bigger packs cost less per coin, and the gifting packs (2,500 to 250,000 coins) are sized for the big gifts.",
  },
  {
    q: "I forgot my password / can't log in — what do I do?",
    a: "Use the Forgot Password link on the sign-in page to receive a reset email. If you signed up with Google, use the Continue with Google button instead of a password.",
  },
  {
    q: "How do I change my reading theme or offline downloads?",
    a: "Open the reader toolbar's theme icon for Dark/Sepia (free) or Midnight/Sakura/Matrix (Platinum). Downloads for offline reading are available to Platinum members from any chapter's menu, and appear under your Library's Downloads tab.",
  },
  {
    q: "How do I report a user, comment, or piece of content?",
    a: "Every profile, comment, and series page has a Report option. Reports go straight to our Trust & Safety team for review — you can also block a user directly from their profile to stop seeing or receiving messages from them.",
  },
  {
    q: "Can I delete my account?",
    a: "Yes — go to Profile → Settings → Account and choose Delete Account. This permanently removes your profile and data; it can't be undone, so make sure it's what you want first.",
  },
  {
    q: "What are AI Shorts?",
    a: "AI Shorts is the third tab in the feed, next to Following and For You. It shows short videos their creators made with AI. Anyone can post one: switch on \"Made with AI\" when you post (it's on already if you post from the AI Shorts tab). Every AI post carries an \"AI-generated\" label, in AI Shorts and anywhere else it appears. Shorts are free to watch and fans can send gifts. Please mark anything AI made or heavily changed; unlabelled AI content can be reported.",
  },
  {
    q: "How do referrals work?",
    a: "Share your invite link from Settings. When someone signs up with it they count as your referral. If they buy Platinum or Oba within 30 days of joining, you get one spin of the referral roulette, which unlocks once their payment has gone 7 days without a refund or chargeback. Every prize is a Platinum-features pass (no Platinum credits): 30 minutes (25%), 2 hours (20%), 6 hours (15%), 1 day (15%), 2 days (10%), 5 days (9%), 7 days (4%) or 14 days (2%). One spin per friend. If you already have Platinum, Oba or a pass, the new pass starts when that ends.",
  },
];

export default function HelpPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <div className="text-center">
        <SectionEyebrow>Help Center</SectionEyebrow>
        <h1 className="font-cinzel text-3xl text-text sm:text-4xl">Frequently Asked Questions</h1>
        <p className="mx-auto mt-3 max-w-xl font-noto text-sm text-muted">
          Answers to the most common questions about reading, coins, Platinum, and publishing on
          ÍléOtaku.
        </p>
      </div>

      <div className="mt-8 flex justify-center"><OnboardingReplayButton /></div>
      <div className="mt-8 flex flex-col gap-3">
        {FAQS.map((faq) => (
          <details
            key={faq.q}
            className="group rounded-2xl border border-bg4 bg-bg2 p-5 open:border-gold/40"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-syne text-sm font-semibold text-text [&::-webkit-details-marker]:hidden">
              {faq.q}
              <span className="shrink-0 font-cinzel text-lg text-gold transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <p className="mt-3 font-noto text-sm leading-relaxed text-muted">{faq.a}</p>
          </details>
        ))}
      </div>

      <div className="mt-12 flex flex-col items-center gap-3 rounded-2xl border border-bg4 bg-bg2 p-8 text-center">
        <Mail className="h-6 w-6 text-gold" />
        <p className="font-syne text-sm font-semibold text-text">Still need help?</p>
        <p className="max-w-sm font-noto text-xs text-muted">
          Our support team is happy to help with anything not covered above.
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <a href="mailto:hello@ileotaku.com" className="btn-primary">
            hello@ileotaku.com
          </a>
          <Link href="/contact" className="btn-ghost">
            Contact Form
          </Link>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 font-noto text-xs text-muted">
        <Link href="/about" className="hover:text-gold hover:underline">
          About
        </Link>
        <Link href="/privacy" className="hover:text-gold hover:underline">
          Privacy Policy
        </Link>
        <Link href="/terms" className="hover:text-gold hover:underline">
          Terms of Service
        </Link>
        <Link href="/creator-agreement" className="hover:text-gold hover:underline">
          Creator Agreement
        </Link>
        <Link href="/cookies" className="hover:text-gold hover:underline">
          Cookie Policy
        </Link>
      </div>
    </div>
  );
}
