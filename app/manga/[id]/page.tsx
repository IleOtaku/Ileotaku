import { seoWork, workPath, SITE_URL } from "@/lib/server/publicSeo";
import type { Metadata } from "next";
import MangaDetailClient from "@/components/manga/MangaDetailClient";
import { getMangaDetail } from "@/lib/manga-api";

interface MangaPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}

// generateMetadata always runs server-side and reads straight from Firestore (see
// lib/publishedSeries.ts) — the worst case if that lookup ever fails is a generic <title> tag,
// caught below, rather than a broken page.
export async function generateMetadata({ params }: MangaPageProps): Promise<Metadata> {
  const { id } = await params;
  const work = await seoWork(id);
  if (!work) return { title: "Manga", robots: { index: false, follow: false } };
  const canonical = SITE_URL + workPath(work);
  const title = `${work.title} by ${work.authorName}`;
  const description = work.description || `Read ${work.title} by ${work.authorName} on ÍléOtaku.`;
  return {
    title, description,
    alternates: { canonical },
    keywords: [work.title, work.authorName, work.authorHandle, ...work.genres, "ÍléOtaku"].filter(Boolean),
    openGraph: { title, description, url: canonical, siteName: "ÍléOtaku",
      type: "book", images: work.coverImage ? [{ url: work.coverImage, alt: work.title }] : [] },
    twitter: { card: "summary_large_image", title, description, images: work.coverImage ? [work.coverImage] : [] },
    robots: { index: true, follow: true },
  };
}

export default async function MangaPage({ params, searchParams }: MangaPageProps) {
  const { id } = await params;
  const { from } = await searchParams;
  const work = await seoWork(id);
  const jsonLd = work ? { "@context": "https://schema.org", "@type": "ComicSeries",
    name: work.title, description: work.description, url: SITE_URL + workPath(work),
    author: { "@type": "Person", name: work.authorName,
      ...(work.authorHandle ? { url: SITE_URL + "/creator/" + encodeURIComponent(work.authorHandle) } : {}) },
    ...(work.coverImage ? { image: work.coverImage } : {}),
    genre: work.genres, inLanguage: "en" } : null;
  return <>
    {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />}
    {work && <section className="sr-only" aria-label="Book search information">
      <h1>{work.title} by {work.authorName}</h1><p>{work.description}</p>
    </section>}
    <MangaDetailClient id={id} from={from} />
  </>;
}
