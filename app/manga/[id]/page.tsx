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
  const { from } = await searchParams;
  try {
    const res = await getMangaDetail(id);
    return { title: res.data.title };
  } catch {
    return { title: "Manga" };
  }
}

export default async function MangaPage({ params, searchParams }: MangaPageProps) {
  const { id } = await params;
  const { from } = await searchParams;
  return <MangaDetailClient id={id} from={from} />;
}
