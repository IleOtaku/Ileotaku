import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, BookOpen } from "lucide-react";
import { getClassicsShelf } from "@/lib/publishedSeries";
import ClassicsCatalog from "@/components/classics/ClassicsCatalog";

export const metadata: Metadata = {
  title: "Classics Library",
  description: "Read public-domain literature on ÍléOtaku. English and French classics, the first five chapters of every book free.",
};
export const dynamic = "force-dynamic";

export default async function ClassicsPage() {
  const works = await getClassicsShelf(60);
  return (
    <main className="mx-auto min-h-[75vh] max-w-7xl px-4 py-10 sm:px-6">
      <Link href="/explore#classics" className="mb-7 inline-flex items-center gap-2 font-syne text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Back to Explore
      </Link>
      <div className="relative mb-8 overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-br from-clay/20 via-bg2 to-bg2 p-7 sm:p-11">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-gold/30 bg-gold/10 px-3 py-1.5 font-syne text-xs text-gold">
          <BookOpen className="h-4 w-4" /> Public domain
        </div>
        <h1 className="font-cinzel text-3xl text-text sm:text-5xl">The Classics Library</h1>
        <p className="mt-4 max-w-2xl font-noto text-sm leading-relaxed text-muted sm:text-base">
          Stories that outlived generations, now with a home at ÍléOtaku.
          Browse imported English and French books. The first five chapters of every book are always free.
        </p>
      </div>
      <ClassicsCatalog works={works} />
    </main>
  );
}
