import type { MetadataRoute } from "next";
import { SITE_URL, seoWorks, workPath } from "@/lib/server/publicSeo";

export const dynamic = "force-dynamic";
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes = ["/", "/reader", "/explore", "/search", "/pricing", "/feed",
    "/classics", "/animation", "/about", "/help", "/contact", "/terms", "/privacy", "/creator-agreement"];
  const works = await seoWorks(3000);
  const creators = new Map<string, string>();
  for (const w of works) if (w.authorHandle) creators.set(w.authorHandle.toLowerCase(), w.authorHandle);
  return [
    ...staticRoutes.map(route => ({
      url: SITE_URL + route,
      changeFrequency: "weekly" as const,
      priority: route === "/" ? 1 : 0.65,
    })),
    ...works.map(w => ({
      url: SITE_URL + workPath(w),
      lastModified: /^\\d{4}-\\d{2}-\\d{2}/.test(w.publishedAt) ? new Date(w.publishedAt) : undefined,
      changeFrequency: "weekly" as const,
      priority: 0.85,
      ...(w.coverImage.startsWith("https://") ? { images: [w.coverImage] } : {}),
    })),
    ...Array.from(creators.values(), handle => ({
      url: SITE_URL + "/creator/" + encodeURIComponent(handle),
      changeFrequency: "weekly" as const,
      priority: 0.75,
    })),
  ];
}
