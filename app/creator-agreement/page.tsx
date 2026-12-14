import { MONETIZATION_MIN_ACCOUNT_DAYS, MONETIZATION_MIN_AUDIENCE, MONETIZATION_MIN_FOLLOWERS } from "@/lib/monetization";
import type { Metadata } from "next";
import { SectionEyebrow } from "@/components/ui";
import { ANIMATION_EPISODE_CREDITS, CREATOR_SPLITS, EARNINGS_HOLD_DAYS, MIN_PAYOUT_KOBO, PLATINUM_MONTHLY_CREDITS, VAT_BPS, formatKobo } from "@/lib/earningsConfig";
import { STICKERS_FREE } from "@/lib/catalog";

export const metadata: Metadata = {
  title: "Creator Agreement",
};

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Rendered from lib/earningsConfig.ts — the same numbers the server ledger uses. */
const REVENUE_SPLIT = [
  { source: "Chapter coin unlocks", creator: pct(CREATOR_SPLITS.coinUnlocks), platform: pct(1 - CREATOR_SPLITS.coinUnlocks) },
  { source: "Reader tips", creator: pct(CREATOR_SPLITS.tips), platform: pct(1 - CREATOR_SPLITS.tips) },
  { source: "Gifts (feed comments, profile, DMs, work pages)", creator: pct(CREATOR_SPLITS.gifts), platform: pct(1 - CREATOR_SPLITS.gifts) },
  { source: "Platinum credits spent on your chapters (from each subscriber's own fee)", creator: `Up to ${pct(CREATOR_SPLITS.platinum)}`, platform: `${pct(1 - CREATOR_SPLITS.platinum)} or more` },
  { source: "Platinum members' animation episode watches (from their unused credits)", creator: `${ANIMATION_EPISODE_CREDITS} credits' worth per episode`, platform: "The rest" },
  ...(STICKERS_FREE
    ? [{ source: "Sticker packs (free for everyone for now)", creator: "—", platform: "—" }]
    : [{ source: "Sticker-pack sales", creator: pct(CREATOR_SPLITS.stickerSales), platform: pct(1 - CREATOR_SPLITS.stickerSales) }]),
  { source: "Flair-pack sales (every creator pack sells at the same price; only admins can raise one)", creator: pct(CREATOR_SPLITS.flairPackSales), platform: pct(1 - CREATOR_SPLITS.flairPackSales) },
  { source: "Feed ad & boost revenue (launch period)", creator: "0%", platform: "100%" },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="font-cinzel text-lg text-gold sm:text-xl">{title}</h2>
      <div className="mt-3 flex flex-col gap-3 font-noto text-sm leading-relaxed text-text/75">
        {children}
      </div>
    </section>
  );
}

export default function CreatorAgreementPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <div className="text-center">
        <SectionEyebrow>Legal</SectionEyebrow>
        <h1 className="font-cinzel text-3xl text-gold sm:text-4xl">Creator Agreement</h1>
        <p className="mt-3 font-noto text-xs text-muted">Last updated: December 2026</p>
      </div>

      <div className="prose mt-12 flex max-w-none flex-col gap-10">
        <Section title="Revenue Split">
          <p>What you keep from every way your work earns on ÍléOtaku:</p>
          <p>
            Shares apply to the real naira ÍléOtaku keeps from each action: what the reader paid for the
            coins they spent, minus VAT ({VAT_BPS / 100}%, already included in every price) and the payment
            processor&rsquo;s fee. Every coin on ÍléOtaku is bought with real money — there are no free or
            promotional coins.
          </p>
          <p>
            <strong>Platinum.</strong> Each Platinum member gets {PLATINUM_MONTHLY_CREDITS} credits a month to
            unlock paid chapters (one credit per coin of the chapter&rsquo;s price). Every credit spent on one of
            your chapters pays you a fixed amount from that member&rsquo;s own subscription: their monthly fee
            after VAT and fees, times {pct(CREATOR_SPLITS.platinum)}, divided by {PLATINUM_MONTHLY_CREDITS}. Annual
            plans are spread evenly across the months they cover. Credits a member doesn&rsquo;t use stay with
            the platform. Unlocking your own work never counts.
          </p>
          <p>
            <strong>Animation.</strong> Episodes are free to watch. When a paying Platinum member finishes one
            of your episodes (each episode counts once per member per month), you earn{" "}
            {ANIMATION_EPISODE_CREDITS} credits&rsquo; worth at that member&rsquo;s credit rate, paid from the part of
            their subscription their chapter credits didn&rsquo;t use. If a member watches more than that covers,
            the animators they watched share it in proportion. This is added when the month closes, two days
            after it ends.
          </p>
          <div className="overflow-hidden rounded-2xl border border-bg4">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-bg2">
                  <th className="p-3 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                    Revenue Source
                  </th>
                  <th className="p-3 font-syne text-xs font-semibold uppercase tracking-wide text-gold2">
                    Creator
                  </th>
                  <th className="p-3 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                    Platform
                  </th>
                </tr>
              </thead>
              <tbody>
                {REVENUE_SPLIT.map((row, i) => (
                  <tr key={row.source} className={i % 2 === 0 ? "bg-bg" : "bg-bg2/50"}>
                    <td className="p-3 font-noto text-sm text-text">{row.source}</td>
                    <td className="p-3 font-syne text-sm font-semibold text-gold2">{row.creator}</td>
                    <td className="p-3 font-noto text-sm text-muted">{row.platform}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Copyright Ownership">
          <p>
            You retain full copyright over every work you publish. Submitting to ÍléOtaku grants
            us a non-exclusive license to host, display, and distribute it on the platform — we
            never take ownership, and you&rsquo;re free to publish the same work elsewhere.
          </p>
        </Section>

        <Section title="Content Standards">
          <p>
            Submissions must be original work you created or hold full rights to publish.
            Plagiarized, stolen, or infringing content is removed on discovery and may result in
            account suspension. All the same content rules from our{" "}
            <a href="/terms" className="text-gold hover:underline">
              Terms of Service
            </a>{" "}
            apply — no CSAM, no shock-value graphic violence, no hate speech.
          </p>
        </Section>

        <Section title="Monetisation">
          <p>
            Anyone can publish on ÍléOtaku for free. Earning money is a programme you qualify for.
            Until monetisation is on for your account, everything you publish is free to read, you
            can&rsquo;t receive tips or gifts, and your episodes don&rsquo;t earn from Platinum. You can turn it on
            in Creator Studio once you have all of these:
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>an approved Creator (blue) or Publisher (purple) badge, which is free and reviewed by the admin team in Settings → Verification. Paid white verification doesn&rsquo;t count;</li>
            <li>an account at least {MONETIZATION_MIN_ACCOUNT_DAYS} days old;</li>
            <li>{MONETIZATION_MIN_FOLLOWERS} followers;</li>
            <li>an audience of {MONETIZATION_MIN_AUDIENCE} people: different readers and viewers who have read one of your chapters, finished one of your episodes or finished one of your videos. We count this on our servers; your own views don&rsquo;t count;</li>
            <li>an account in good standing.</li>
          </ul>
          <p>
            We may also turn monetisation on for founding creators and publishers we sign directly.
            We may pause it for fraud, fake engagement, or breaking these terms or our content rules.
            When monetisation is paused, your work becomes free to read and tips and gifts close. Money you
            already earned stays yours and is paid as normal, unless it came from the fraud itself.
          </p>
        </Section>

        <Section title="Chapter Pricing">
          <p>
            The first five chapters of every series are free. With monetisation on, you can charge
            1–15 coins for each later chapter, or set one price for the whole book. Platinum credits are
            only spent on priced chapters. Oba members get more credits a month; every credit is still
            paid from that member&apos;s own fee, so a credit is never worth more than their membership. If your badge or monetisation is removed, priced chapters
            become free to read, and readers keep the chapters they already unlocked.
          </p>
        </Section>

        <Section title="Payout Terms">
          <p>
            Earnings are added to your creator balance the moment they happen, and you can see every
            entry in Creator Studio → Payout. Each earning is <strong>pending for {EARNINGS_HOLD_DAYS} days</strong>{" "}
            (the window in which most refunds and card disputes arrive) and then becomes available. Payouts
            of available money are sent monthly through Paystack to your verified Nigerian bank account.
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              Balances of {formatKobo(MIN_PAYOUT_KOBO)} or more are paid in full. Smaller balances roll over to
              the next payout — nothing is ever forfeited.
            </li>
            <li>ÍléOtaku pays the Paystack transfer fee; it is never deducted from your payout.</li>
            <li>
              Each entry shows how it was worked out: what the buyer paid, the VAT and card fees, your share and
              what ÍléOtaku keeps.
            </li>
            <li>
              If the payment behind an earning is refunded or lost to a card dispute while that earning is still
              pending, the earning may be reversed. Our team reviews each case by hand and the reversal appears
              as its own entry in your activity.
            </li>
            <li>
              If a transfer fails or is reversed by the bank, the money goes straight back to your balance
              and is included in the next payout.
            </li>
            <li>
              For your security, payouts pause for 72 hours after you change your bank account, and we
              notify you whenever it changes.
            </li>
            <li>
              Earnings from purchases that are refunded or disputed may be reversed, and so may confirmed
              fraud, always with a written explanation. The hold period means this is normally caught before the money is paid out.
            </li>
          </ul>
        </Section>

        <Section title="Feed Monetization Disclosure">
          <p>
            During the launch period, ÍléOtaku retains 100% of ad and boost revenue generated on
            the Creator Feed (separate from your published manga/manhwa earnings, which follow
            the split above and are unaffected by this). This is disclosed here so it&rsquo;s never a
            surprise — we&rsquo;ll announce clearly if and when Feed monetization terms change.
          </p>
        </Section>

        <Section title="Application and Review Process">
          <p>
            Anyone can activate a free creator account and submit a work. Our editorial team
            reviews new submissions within 5-7 business days for originality and content
            standards before a title goes live.
          </p>
        </Section>

        <Section title="Termination">
          <p>
            We may remove a work or suspend a creator account for repeated content-standard
            violations, confirmed plagiarism, or fraudulent activity. You may withdraw your own
            work or deactivate your creator account at any time from Creator Studio.
          </p>
        </Section>
      </div>
    </div>
  );
}
