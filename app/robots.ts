import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/server/publicSeo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin/", "/settings/", "/messages/", "/api/", "/auth/", "/creator/dashboard/", "/profile/settings/"] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
