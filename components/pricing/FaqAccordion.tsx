"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { CREATOR_SPLITS, EARNINGS_HOLD_DAYS, PLATINUM_MONTHLY_CREDITS } from "@/lib/earningsConfig";

const FAQS = [
  {
    q: "Can I cancel Platinum anytime?",
    a: "Yes — cancel anytime from your profile settings and you'll keep Platinum until the end of your current billing period.",
  },
  { q: "Do coins expire?", a: "No. Coins you buy stay in your account until you spend them." },
  {
    q: "How do Platinum credits work?",
    a: `Every month Platinum gives you ${PLATINUM_MONTHLY_CREDITS} credits to unlock paid chapters, one credit per coin of the chapter's price (a 5-coin chapter takes 5 credits). Chapters you unlock stay yours for good. Credits reset on the 1st of each month and don't roll over; once they're used up, you can keep unlocking with coins.`,
  },
  {
    q: "What happens to my library if I cancel Platinum?",
    a: "Everything you've bookmarked or unlocked, with coins or Platinum credits, stays yours. You just stop getting new monthly credits and the other Platinum perks.",
  },
  {
    q: "Is Platinum available in my country?",
    a: "Yes — ÍléOtaku is available everywhere. Checkout charges in Nigerian Naira (₦) via Paystack, with an approximate USD equivalent shown for reference; your bank or card network converts to your local currency automatically.",
  },
  {
    q: "How do creators get paid?",
    a: `Creators keep ${Math.round(CREATOR_SPLITS.coinUnlocks * 100)}% of what readers pay to unlock their chapters and ${Math.round(CREATOR_SPLITS.tips * 100)}% of tips, after VAT and payment fees. With Platinum, every credit you spend on a chapter pays its creator from your own subscription: ${Math.round(CREATOR_SPLITS.platinum * 100)}% of it is set aside for the creators you unlock. Earnings become payable ${EARNINGS_HOLD_DAYS} days after they're earned and are paid to the creator's bank.`,
  },
  {
    q: "Can I switch between Monthly and Annual billing?",
    a: "Yes, anytime from your profile's Membership card — the change applies at your next renewal.",
  },
  {
    q: "What payment methods are supported?",
    a: "Card and mobile money payments via Paystack, supporting major African payment providers.",
  },
  {
    q: "Is there a free trial for Platinum?",
    a: "New accounts get a taste of Platinum features during their first week — no card required.",
  },
];

/** FAQ accordion with a smooth height/opacity expand-collapse animation. */
export default function FaqAccordion() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section className="px-4 py-20 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-10 text-center">
          <h2 className="font-cinzel text-2xl text-text sm:text-3xl">Frequently asked questions</h2>
        </div>

        <div className="flex flex-col gap-3">
          {FAQS.map((item, i) => {
            const open = openIndex === i;
            return (
              <div key={item.q} className="rounded-xl border border-bg4 bg-bg2">
                <button
                  type="button"
                  onClick={() => setOpenIndex(open ? null : i)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                >
                  <span className="font-syne text-sm font-semibold text-text">{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-muted transition-transform ${
                      open ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.25, ease: "easeInOut" }}
                      className="overflow-hidden"
                    >
                      <p className="px-5 pb-4 font-noto text-sm text-muted">{item.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
