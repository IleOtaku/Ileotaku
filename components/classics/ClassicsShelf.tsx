"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getClassicsShelf } from "@/lib/publishedSeries";
import type { PublishedSeries } from "@/types";

/** Browse sidebar shelf only displays imported works with real reader routes. */
export default function ClassicsShelf() {
  const [works, setWorks] = useState<PublishedSeries[]>([]);
  useEffect(() => {
    let active = true;
    getClassicsShelf(4).then((list) => { if (active) setWorks(list); }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (works.length === 0) return null;
  return (
    <section className="border-b border-bg4 px-3 py-3">
      <p className="mb-2 font-syne text-xs font-semibold text-gold">📚 Classics — free forever</p>
      <div className="grid grid-cols-4 gap-2">
        {works.map((work) => (
          <Link key={work.id} href={`/story/${encodeURIComponent(work.id)}`} title={work.title} className="group">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={work.coverImage} alt={work.title} loading="lazy"
              className="aspect-[2/3] w-full rounded object-cover transition-opacity group-hover:opacity-75" />
          </Link>
        ))}
      </div>
      <Link href="/explore#classics" className="mt-2 inline-block text-xs text-clay2 hover:underline">See all classics →</Link>
    </section>
  );
}
