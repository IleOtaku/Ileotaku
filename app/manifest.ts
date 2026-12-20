import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { isAndroidUserAgent } from "@/lib/platform";

/**
 * The web app manifest. On Android the site is not installable (display "browser"): Android users
 * get the ÍléOtaku app instead (components/layout/GetAppPrompt.tsx keeps pointing them to it), so
 * a home-screen web app never takes its place. Other devices can still install the site.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const android = isAndroidUserAgent((await headers()).get("user-agent"));
  const sizes = [72, 96, 128, 144, 152, 192, 384, 512];
  return {
    name: "ÍléOtaku",
    short_name: "ÍléOtaku",
    description: "African manga, comics and original stories. Read free, create and connect.",
    start_url: "/",
    scope: "/",
    display: android ? "browser" : "standalone",
    background_color: "#0c0a07",
    theme_color: "#c4622d",
    categories: ["books", "entertainment", "social"],
    icons: sizes.map((s) => ({ src: `/icons/icon-${s}.png`, sizes: `${s}x${s}`, type: "image/png" })),
  };
}
