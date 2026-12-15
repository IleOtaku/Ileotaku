import type { MetadataRoute } from "next";

/** Lets phones install the site from the browser with the right name, colours and icon. */
export default function manifest(): MetadataRoute.Manifest {
  const sizes = [72, 96, 128, 144, 152, 192, 384, 512];
  return {
    name: "ÍléOtaku",
    short_name: "ÍléOtaku",
    description: "African manga, comics and original stories. Read free, create and connect.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0c0a07",
    theme_color: "#c4622d",
    categories: ["books", "entertainment", "social"],
    icons: sizes.map((s) => ({ src: `/icons/icon-${s}.png`, sizes: `${s}x${s}`, type: "image/png" })),
  };
}
