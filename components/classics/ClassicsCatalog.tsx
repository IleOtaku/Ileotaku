"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Search, ArrowUpDown } from "lucide-react";
import type { PublishedSeries } from "@/types";

type Sort = "title" | "author" | "chapters";
export default function ClassicsCatalog({ works }: { works: PublishedSeries[] }) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("title");
  const displayed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return works.filter(work => !q || [work.title, work.authorName, work.language]
      .some(value => String(value ?? "").toLowerCase().includes(q)))
      .sort((a, b) => sort === "author"
        ? a.authorName.localeCompare(b.authorName)
        : sort === "chapters"
          ? (b.chapterCount ?? 0) - (a.chapterCount ?? 0)
          : a.title.localeCompare(b.title));
  }, [works, search, sort]);

  return (
    <>
      <div className="mb-8 flex flex-wrap items-center gap-3 rounded-2xl border border-bg4 bg-bg2 p-4">
        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Find a title or author..." aria-label="Search imported Classics"
            className="input-base w-full pl-10" />
        </label>
        <div className="flex items-center gap-2">
          <ArrowUpDown className="h-4 w-4 text-muted" />
          <label htmlFor="classics-sort" className="sr-only">Sort Classics</label>
          <select id="classics-sort" value={sort} onChange={e => setSort(e.target.value as Sort)} className="input-base">
            <option value="title">Title A–Z</option>
            <option value="author">Author A–Z</option>
            <option value="chapters">Most chapters</option>
          </select>
        </div>
        <span className="font-noto text-xs text-muted">{displayed.length} of {works.length} books</span>
      </div>
      {works.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-bg4 bg-bg2 p-10 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-gold" />
          <h2 className="mt-4 font-cinzel text-xl text-text">The Classics import is pending</h2>
          <p className="mx-auto mt-3 max-w-lg font-noto text-sm text-muted">
            No public-domain books have been imported into the live Firestore catalog yet.
            The library will appear here after the administrator runs the verified import.
          </p>
        </div>
      ) : displayed.length === 0 ? (
        <p className="rounded-2xl border border-bg4 p-10 text-center font-noto text-sm text-muted">No Classics match this search.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {displayed.map(work => (
            <Link key={work.id} href={"/story/" + encodeURIComponent(work.id)}
              className="group overflow-hidden rounded-2xl border border-bg4 bg-bg2 transition-all hover:-translate-y-1 hover:border-gold/60">
              <div className="relative aspect-[2/3] overflow-hidden bg-bg3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={work.coverImage} alt={work.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                <span className="absolute left-2 top-2 rounded-full bg-black/75 px-2 py-1 font-syne text-[10px] font-semibold text-white">FREE</span>
              </div>
              <div className="p-3">
                <h3 className="line-clamp-2 font-syne text-sm font-semibold text-text">{work.title}</h3>
                <p className="mt-1 line-clamp-1 font-noto text-xs text-muted">{work.authorName}</p>
                <p className="mt-2 font-noto text-[11px] text-gold2">{work.chapterCount} chapters · {work.language === "French" ? "Français" : "English"}</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
