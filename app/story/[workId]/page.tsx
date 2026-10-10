import { seoWork, workPath, SITE_URL } from "@/lib/server/publicSeo";
import type { Metadata } from "next";
import ProseDetailClient from "@/components/reader/ProseDetailClient";
import { getPublishedSeries } from "@/lib/publishedSeries";

interface StoryPageProps {
  params: Promise<{ workId: string }>;
}

export async function generateMetadata({ params }: StoryPageProps): Promise<Metadata> {
  const { workId } = await params;
  const work = await seoWork(workId);
  if (!work) return { title: "Prose Story", robots: { index: false, follow: false } };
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

/** Prose work details/landing page — the reader itself lives at /story/[workId]/read/[chapterId]. */
export default async function StoryPage({ params }: StoryPageProps) {
  const { workId } = await params;
  const work = await seoWork(workId);
  const jsonLd = work ? { "@context": "https://schema.org", "@type": "Book",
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
    <ProseDetailClient workId={workId} />
  </>;
}
