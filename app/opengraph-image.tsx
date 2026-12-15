import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The picture a link to ÍléOtaku shows on WhatsApp, X, Instagram DMs and the rest. Pages with
 * their own cover (a story, a manga, a profile) set their own og:image and win over this one.
 */
export const alt = "ÍléOtaku: African manga, comics and stories";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const STRIPE = ["#c4622d", "#d4a843", "#1f6b4c", "#d4a843"];

export default async function Image() {
  const logo = await readFile(join(process.cwd(), "public/icons/icon-512.png"));
  const src = `data:image/png;base64,${logo.toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{
        width: "100%", height: "100%", display: "flex", flexDirection: "column",
        background: "radial-gradient(ellipse at 80% 15%, rgba(212,168,67,0.28), transparent 55%), linear-gradient(125deg, #201911, #0c0a07 70%)",
        color: "#f3e9d8",
      }}>
        <div style={{ display: "flex", height: 14, width: "100%" }}>
          {Array.from({ length: 24 }, (_, i) => <div key={i} style={{ flex: 1, background: STRIPE[i % STRIPE.length] }} />)}
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", padding: "0 80px", gap: 56 }}>
          <img src={src} width={300} height={300} alt="" />
          <div style={{ display: "flex", flexDirection: "column", maxWidth: 680 }}>
            <div style={{ fontSize: 26, letterSpacing: 8, color: "#d4a843", textTransform: "uppercase" }}>Africa&apos;s manga &amp; comics home</div>
            <div style={{ display: "flex", fontSize: 92, fontWeight: 700, marginTop: 14, lineHeight: 1 }}>
              <span style={{ color: "#d4a843" }}>Ílé</span><span style={{ color: "#c4622d" }}>Otaku</span>
            </div>
            <div style={{ fontSize: 36, marginTop: 26, lineHeight: 1.3, color: "#e8dcc6" }}>
              Read, create and connect over stories by African storytellers. Free to start.
            </div>
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "0 80px 44px", fontSize: 26, color: "#a89a84" }}>
          <span>ileotaku.com</span><span>Manga · Comics · Prose · Shorts</span>
        </div>
      </div>
    ),
    size,
  );
}
