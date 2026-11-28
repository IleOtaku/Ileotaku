"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { CREATOR_SPLITS } from "@/lib/earningsConfig";

export interface EarningsBreakdownItem {
  label: string;
  percent: number;
  color: string;
}

// Your share of the verified naira behind each stream (lib/earningsConfig.ts — the same numbers
// the server ledger posts). Phantom rewards and cosmetic purchases never create cash earnings.
const DEFAULT_BREAKDOWN: EarningsBreakdownItem[] = [
  { label: "Paid Chapter Unlocks", percent: Math.round(CREATOR_SPLITS.coinUnlocks * 100), color: "bg-gold" },
  { label: "Tips", percent: Math.round(CREATOR_SPLITS.tips * 100), color: "bg-clay2" },
  { label: "Platinum (share of each reader's fee)", percent: Math.round(CREATOR_SPLITS.platinum * 100), color: "bg-plat" },
  { label: "Feed Ads (launch period)", percent: Math.round(CREATOR_SPLITS.adRevenue * 100), color: "bg-green2" },
];

export interface EarningsChartProps {
  breakdown?: EarningsBreakdownItem[];
}

/** Horizontal bar breakdown of where creator earnings come from, animating its fill in on mount. */
export default function EarningsChart({ breakdown = DEFAULT_BREAKDOWN }: EarningsChartProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="mt-4 flex flex-col gap-4">
      {breakdown.map((item) => (
        <div key={item.label}>
          <div className="mb-1.5 flex items-center justify-between font-noto text-xs text-muted">
            <span className="font-syne font-semibold text-text">{item.label}</span>
            <span>{item.percent}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-bg4">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: mounted ? `${item.percent}%` : 0 }}
              transition={{ duration: 0.8, ease: "easeOut" }}
              className={`h-full rounded-full ${item.color}`}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
