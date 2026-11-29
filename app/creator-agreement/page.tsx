import type { Metadata } from "next";
import { SectionEyebrow } from "@/components/ui";
import { CREATOR_SPLITS, MIN_PAYOUT_KOBO, formatKobo } from "@/lib/earningsConfig";

export const metadata: Metadata = {
  title: "Creator Agreement",
};

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Rendered from lib/earningsConfig.ts — the same numbers the server ledger uses. */
const REVENUE_SPLIT = [
  { source: "Chapter coin unlocks", creator: pct(CREATOR_SPLITS.coinUnlocks), platform: pct(1 - CREATOR_SPLITS.coinUnlocks) },
  { source: "Reader tips", creator: pct(CREATOR_SPLITS.tips), platform: pct(1 - CREATOR_SPLITS.tips) },
  { source: "Platinum subscriptions (each subscriber's fee, shared by what they read)", creator: pct(CREATOR_SPLITS.platinum), platform: pct(1 - CREATOR_SPLITS.platinum) },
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
        <p className="mt-3 font-noto text-xs text-muted">Last updated: November 2026</p>
      </div>

      <div className="prose mt-12 flex max-w-none flex-col gap-10">
        <Section title="Revenue Split">
          <p>What you keep from every way your work earns on ÍléOtaku:</p>
          <p>
            Shares apply to the real naira behind each action. Coin unlocks and tips earn your share of
            what the reader actually paid for those coins. Every coin on ÍléOtaku is bought with real
            money — there are no free or promotional coins.
          </p>
          <p>
            Platinum is shared <strong>per subscriber</strong>: {pct(CREATOR_SPLITS.platinum)} of each
            subscriber&rsquo;s monthly fee is divided among the creators that subscriber read that month, in
            proportion to the chapters they opened (each chapter counts once a month). Annual plans are
            spread evenly across the months they cover. Reading your own work never counts.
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

        <Section title="Chapter Pricing and Verification">
          <p>
            The first five chapters of every series are free. Only approved Creator (blue) or
            Publisher (purple) verified accounts, founders, and administrators may charge
            1–15 coins for later chapters. Free creator/publisher verification is reviewed
            by the admin team in Settings → Verification. Paid white verification does not
            unlock chapter pricing.
          </p>
          <p>
            Unverified creators can still publish free chapters, receive tips, and earn their
            share of Platinum reads. If creator or publisher verification is revoked,
            priced chapters become free to read while past reader unlocks remain recorded.
          </p>
        </Section>

        <Section title="Payout Terms">
          <p>
            Earnings are added to your creator balance the moment they happen, and you can see every
            entry in Creator Studio → Payout. Payouts are sent monthly through Paystack to your verified
            Nigerian bank account.
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              Balances of {formatKobo(MIN_PAYOUT_KOBO)} or more are paid in full. Smaller balances roll over to
              the next payout — nothing is ever forfeited.
            </li>
            <li>ÍléOtaku pays the Paystack transfer fee; it is never deducted from your payout.</li>
            <li>
              If a transfer fails or is reversed by the bank, the money goes straight back to your balance
              and is included in the next payout.
            </li>
            <li>
              For your security, payouts pause for 72 hours after you change your bank account, and we
              notify you whenever it changes.
            </li>
            <li>
              Platinum shares for a month are finalised two days after it ends. Purchases that are refunded
              or disputed are excluded, and confirmed fraud may be reversed with a written explanation.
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
