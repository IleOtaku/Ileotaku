import { Bot } from "lucide-react";
import { AI_LABEL } from "@/lib/aiShorts";

/** Shown on every post its creator marked "Made with AI". */
export default function AiLabel({ aiGenerated, className = "" }: { aiGenerated?: boolean; className?: string }) {
  if (aiGenerated !== true) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 font-noto text-[11px] font-semibold text-plat2 backdrop-blur ${className}`}
      title="The creator says this was made with AI"
    >
      <Bot className="h-3 w-3" /> {AI_LABEL}
    </span>
  );
}
