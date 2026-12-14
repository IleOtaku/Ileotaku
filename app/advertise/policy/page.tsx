import type { Metadata } from "next";
import Link from "next/link";
import { AD_CLICK_CAP, AD_FREQUENCY_CAP, AD_MIN_BUDGET_KOBO, AD_RATES, AD_VAT_BPS, nairaLabel } from "@/lib/adsConfig";

export const metadata: Metadata = { title: "Ad policy and terms" };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="font-cinzel text-lg text-gold">{title}</h2>
      <div className="mt-2 flex flex-col gap-2 font-noto text-sm leading-relaxed text-text/80">{children}</div>
    </section>
  );
}

export default function AdPolicyPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-14 sm:px-6">
      <div>
        <h1 className="font-cinzel text-3xl text-ivory">ÍléOtaku Ads: policy and terms</h1>
        <p className="mt-2 font-noto text-sm text-muted">The rules every ad follows, and how billing works. <Link href="/advertise" className="text-gold hover:underline">Back to Ads</Link></p>
      </div>

      <Section title="Who sees ads">
        <p>Ads show to visitors and free accounts in the feed, on the home page and in the comic and novel readers. Platinum and Oba members, and anyone in a paid ad-free hour, never see ads. Some readers are teenagers, so every ad must be suitable for ages 13 and up.</p>
        <p>Creators do not earn from ads shown next to their work; ad revenue goes to ÍléOtaku.</p>
      </Section>

      <Section title="Not allowed">
        <ul className="list-disc pl-5">
          <li>Sexual or adult content, dating services, or anything sexually suggestive.</li>
          <li>Gambling, betting, lotteries, loan sharks and get-rich-quick or “double your money” schemes.</li>
          <li>Alcohol, tobacco, vapes, drugs, weapons or prescription medicine.</li>
          <li>Crypto token sales, forex signals and unregulated investment offers.</li>
          <li>Misleading claims, fake buttons, fake system messages, or images that imitate ÍléOtaku’s own interface.</li>
          <li>Impersonating a person, brand or government body, or using material you don’t have the rights to (including anime or manga art you don’t own).</li>
          <li>Hate, harassment, shocking or violent content, or political and election ads.</li>
          <li>Links to malware, phishing, auto-downloads, or pages that don’t match the ad.</li>
        </ul>
      </Section>

      <Section title="Review">
        <p>Every ad is reviewed by a person before it runs, usually within one working day. If we ask for changes you’ll see a note on the campaign; fix it and submit again. Editing the image, text, link, placements or genres of an approved campaign sends it back to review. We can pause any ad that breaks these rules, including after approval.</p>
      </Section>

      <Section title="Prices and billing">
        <p>Fixed prices, no bidding: Awareness campaigns pay {nairaLabel(AD_RATES.awareness.rateKobo)} per 1,000 viewable impressions; Traffic campaigns pay {nairaLabel(AD_RATES.traffic.rateKobo)} per click. The price in force when you create a campaign stays with it.</p>
        <p>Campaigns are prepaid by card through Paystack, from {nairaLabel(AD_MIN_BUDGET_KOBO)} per top-up. VAT at {AD_VAT_BPS / 100}% is added at checkout. Business customers who prefer a bank transfer can contact us and we’ll add the budget manually.</p>
        <p>An impression only counts when at least half of the ad is on screen for one continuous second, in a visible browser tab (the IAB/MRC viewability standard). The same person is charged for at most {AD_FREQUENCY_CAP} impressions and {AD_CLICK_CAP} clicks per campaign per day; repeated, automated or self-generated views and clicks aren’t charged.</p>
      </Section>

      <Section title="Refunds">
        <p>Unspent budget is refundable. End your campaign and <Link href="/contact" className="text-gold hover:underline">contact us</Link>; we return what’s left to the card or account it came from, minus nothing. Delivered impressions and clicks are not refundable. If we remove a campaign for breaking these rules, unspent budget is still refunded unless the ad was fraudulent.</p>
      </Section>

      <Section title="Your data">
        <p>You see totals: impressions, clicks, spend, by day, placement and ad. You never see who viewed or clicked. See our <Link href="/privacy" className="text-gold hover:underline">Privacy Policy</Link>.</p>
      </Section>
    </div>
  );
}
