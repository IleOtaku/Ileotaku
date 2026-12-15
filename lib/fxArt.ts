/**
 * Ileotaku's own effect art: the crowns, coins, sparks, embers, petals, lightning, drums, dragon,
 * snowflakes and the rest that Oba auras, entrances, arrivals and flair packs are drawn with.
 * No emoji anywhere: every piece is vector data here, drawn the same way by the website
 * (components/oba/FxSprite.tsx, inline SVG) and the app (react-native-svg).
 *
 * A sprite is a stack of layers on a 100×100 canvas. Textures are made, not downloaded:
 * gold foil, embers and petals are multi-stop gradients; kente is woven from stripes clipped to the
 * shape. Paint "$a" / "$b" is replaced by the wearer's colours, so a spark or ember takes on their
 * accent while a coin stays gold.
 *
 * Old records stored emoji (pack particles, entrance glyphs, badges); `fxSpriteFor` maps each to
 * the drawing that replaced it, so nothing ever renders an emoji again.
 *
 * Pure and client-safe. The app keeps a snapshot of this file in src/shared/fxArt.ts.
 */

/** "#rrggbb", "$a" (accent), "$b" (second colour), "url(#id)" for this sprite's gradient, or "none". */
export type FxPaint = string;
export interface FxStop { at: number; color: string; opacity?: number }
export interface FxGradient {
  id: string;
  kind: "linear" | "radial";
  stops: FxStop[];
  /** linear: 0..1 box coordinates; radial: cx, cy, r (and optional focus fx, fy). */
  x1?: number; y1?: number; x2?: number; y2?: number;
  cx?: number; cy?: number; r?: number; fx?: number; fy?: number;
}
export interface FxLayer {
  d: string;
  fill?: FxPaint;
  stroke?: FxPaint;
  width?: number;
  opacity?: number;
  /** Clip this layer to one of the sprite's clip shapes. */
  clip?: string;
}
export interface FxSpriteDef {
  id: string;
  label: string;
  layers: FxLayer[];
  gradients?: FxGradient[];
  clips?: { id: string; d: string }[];
  /** Drawn partly in the wearer's colours. */
  tinted?: boolean;
}

/* ------------------------------------------------------------------ path tools */

type Matrix = [number, number, number, number, number, number];
const round = (n: number) => Math.round(n * 100) / 100;

/** Transform every coordinate pair in an absolute-command path (M, L, C, Q, Z only). */
function transform(d: string, [a, b, c, dd, e, f]: Matrix): string {
  return d.replace(/(-?\d*\.?\d+)[ ,]+(-?\d*\.?\d+)/g, (_, xs: string, ys: string) => {
    const x = Number(xs), y = Number(ys);
    return `${round(a * x + c * y + e)} ${round(b * x + dd * y + f)}`;
  });
}
function rotate(d: string, deg: number, cx = 50, cy = 50): string {
  const r = (deg * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  return transform(d, [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy]);
}
function place(d: string, scale: number, dx: number, dy: number): string {
  return transform(d, [scale, 0, 0, scale, dx, dy]);
}
/** An ellipse as four cubic curves (arcs aren't used, so every path stays transformable). */
function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  const k = 0.5523, ox = rx * k, oy = ry * k;
  return `M${cx - rx} ${cy} C${cx - rx} ${cy - oy} ${cx - ox} ${cy - ry} ${cx} ${cy - ry} C${cx + ox} ${cy - ry} ${cx + rx} ${cy - oy} ${cx + rx} ${cy} C${cx + rx} ${cy + oy} ${cx + ox} ${cy + ry} ${cx} ${cy + ry} C${cx - ox} ${cy + ry} ${cx - rx} ${cy + oy} ${cx - rx} ${cy}Z`;
}
const circle = (cx: number, cy: number, r: number) => ellipse(cx, cy, r, r);
const repeatAround = (d: string, n: number, offset = 0) => Array.from({ length: n }, (_, i) => rotate(d, offset + (360 / n) * i)).join(" ");
/** Parallel bands across the canvas at an angle: the threads kente is woven from. */
function bands(widths: number[], angle: number): string[] {
  const out: string[] = [];
  let x = -60;
  let i = 0;
  while (x < 160) {
    const w = widths[i % widths.length] ?? 6;
    out.push(rotate(`M${round(x)} -60 L${round(x + w)} -60 L${round(x + w)} 160 L${round(x)} 160Z`, angle));
    x += w;
    i++;
  }
  return out;
}

/* ------------------------------------------------------------------ textures */

const GOLD: FxStop[] = [
  { at: 0, color: "#7a5410" }, { at: 0.22, color: "#e8b94a" }, { at: 0.42, color: "#fff4c2" },
  { at: 0.58, color: "#d4a843" }, { at: 0.8, color: "#ffe08a" }, { at: 1, color: "#8a6014" },
];
const gold = (id = "gold", angle: [number, number, number, number] = [0.1, 0, 0.9, 1]): FxGradient =>
  ({ id, kind: "linear", x1: angle[0], y1: angle[1], x2: angle[2], y2: angle[3], stops: GOLD });
const KENTE = ["#d4a843", "#1f8a4c", "#d4a843", "#c0392b", "#111111"];

/* ------------------------------------------------------------------ shapes */

const SPARK = "M50 2 C53 36 64 47 98 50 C64 53 53 64 50 98 C47 64 36 53 2 50 C36 47 47 36 50 2Z";
const STAR = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 21 : 48, a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${round(50 + Math.cos(a) * r)} ${round(54 + Math.sin(a) * r)}`);
  }
  return `M${pts.join(" L")}Z`;
})();
/** The lit half of each star point, for a cut-gem look. */
const STAR_FACETS = (() => {
  const out: string[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (Math.PI / 5) * (2 * i) - Math.PI / 2, b = (Math.PI / 5) * (2 * i - 1) - Math.PI / 2;
    out.push(`M50 54 L${round(50 + Math.cos(a) * 48)} ${round(54 + Math.sin(a) * 48)} L${round(50 + Math.cos(b) * 21)} ${round(54 + Math.sin(b) * 21)}Z`);
  }
  return out.join(" ");
})();
const FLAME = "M50 4 C60 24 80 40 80 64 C80 84 66 97 50 97 C34 97 20 84 20 64 C20 48 30 40 34 26 C40 36 44 40 46 44 C46 30 46 16 50 4Z";
const FLAME_CORE = "M50 40 C56 52 66 60 66 74 C66 86 59 92 50 92 C41 92 34 86 34 74 C34 64 42 58 50 40Z";
const PETAL = "M50 97 C24 84 8 58 18 30 C24 12 40 8 50 22 C60 8 76 12 82 30 C92 58 76 84 50 97Z";
const BLOSSOM_PETAL = place("M50 50 C40 44 30 32 34 18 C37 9 45 8 50 14 C55 8 63 9 66 18 C70 32 60 44 50 50Z", 1, 0, 0);
const CROWN = "M10 80 L6 30 L28 50 L38 18 L50 44 L62 18 L72 50 L94 30 L90 80Z";
const CROWN_BAND = "M10 80 L90 80 L91 92 L9 92Z";
const BOLT = "M60 2 L18 56 L46 56 L34 98 L84 38 L56 38 L70 2Z";
const HEART = "M50 92 C26 74 6 58 6 34 C6 18 18 8 31 8 C40 8 46 13 50 20 C54 13 60 8 69 8 C82 8 94 18 94 34 C94 58 74 74 50 92Z";
const MOON = "M64 6 C40 10 22 30 22 54 C22 78 42 96 66 96 C76 96 86 92 92 86 C84 88 76 88 68 84 C50 76 40 58 42 40 C44 24 54 12 64 6Z";
const NOTE = "M38 18 L86 8 L86 72 C86 82 77 88 68 88 C59 88 54 82 54 76 C54 68 62 62 72 62 C75 62 77 63 78 64 L78 28 L46 35 L46 80 C46 90 37 96 28 96 C19 96 14 90 14 84 C14 76 22 70 32 70 C35 70 37 71 38 72Z";
const GEM = "M24 12 L76 12 L96 38 L50 96 L4 38Z";
const LEAF = "M50 96 C30 80 14 56 18 30 C22 12 36 4 50 4 C64 4 78 12 82 30 C86 56 70 80 50 96Z";
const SNOW_ARM = "M50 50 L50 6 M50 20 L40 11 M50 20 L60 11 M50 33 L41 25 M50 33 L59 25";

/* ------------------------------------------------------------------ catalogue */

export const FX_SPRITES: Record<string, FxSpriteDef> = {
  spark: {
    id: "spark", label: "Spark", tinted: true,
    gradients: [{ id: "g", kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [{ at: 0, color: "#ffffff" }, { at: 0.3, color: "#fffbe8" }, { at: 0.7, color: "$a" }, { at: 1, color: "$a", opacity: 0.6 }] }],
    layers: [{ d: SPARK, fill: "url(#g)" }, { d: circle(50, 50, 6), fill: "#ffffff" }],
  },
  sparkle: {
    id: "sparkle", label: "Sparkle", tinted: true,
    gradients: [{ id: "g", kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [{ at: 0, color: "#ffffff" }, { at: 0.35, color: "#fffbe8" }, { at: 1, color: "$a" }] }],
    layers: [
      { d: place(SPARK, 0.72, 4, 24), fill: "url(#g)" },
      { d: place(SPARK, 0.36, 60, 4), fill: "url(#g)" },
      { d: place(SPARK, 0.26, 70, 70), fill: "url(#g)", opacity: 0.9 },
    ],
  },
  star: {
    id: "star", label: "Star", tinted: true,
    gradients: [{ id: "g", kind: "linear", x1: 0.2, y1: 0, x2: 0.8, y2: 1, stops: [{ at: 0, color: "#fff7d6" }, { at: 0.45, color: "$a" }, { at: 1, color: "$b" }] }],
    layers: [{ d: STAR, fill: "url(#g)" }, { d: STAR_FACETS, fill: "#ffffff", opacity: 0.32 }],
  },
  coin: {
    id: "coin", label: "Gold coin",
    gradients: [gold(), gold("rim", [0.9, 1, 0.1, 0])],
    layers: [
      { d: circle(50, 50, 47), fill: "url(#rim)" },
      { d: circle(50, 50, 39), fill: "url(#gold)" },
      { d: circle(50, 50, 39), stroke: "#8a6014", width: 2.5, fill: "none", opacity: 0.7 },
      { d: place(CROWN, 0.42, 29, 26), fill: "#9a6b12", opacity: 0.85 },
      { d: place(CROWN_BAND, 0.42, 29, 26), fill: "#9a6b12", opacity: 0.85 },
      { d: "M24 30 C32 18 46 12 60 14 C46 18 34 26 28 38Z", fill: "#ffffff", opacity: 0.55 },
    ],
  },
  crown: {
    id: "crown", label: "Crown",
    gradients: [gold(), gold("band", [0, 0, 1, 0])],
    layers: [
      { d: CROWN, fill: "url(#gold)", stroke: "#6b4a00", width: 2 },
      { d: "M6 30 L28 50 L38 18 L50 44 L62 18 L72 50 L94 30 L90 44 L72 62 L62 34 L50 58 L38 34 L28 62 L10 44Z", fill: "#ffffff", opacity: 0.18 },
      { d: CROWN_BAND, fill: "url(#band)", stroke: "#6b4a00", width: 2 },
      { d: [circle(6, 28, 5), circle(38, 16, 5), circle(62, 16, 5), circle(94, 28, 5)].join(" "), fill: "#fff4c2", stroke: "#8a6014", width: 1.5 },
      { d: ellipse(50, 66, 7, 8), fill: "#c0392b", stroke: "#6b1010", width: 1.5 },
      { d: ellipse(28, 69, 5, 6), fill: "#1f8a4c", stroke: "#0d4a28", width: 1.5 },
      { d: ellipse(72, 69, 5, 6), fill: "#2f6fd6", stroke: "#123a80", width: 1.5 },
      { d: ellipse(47.5, 63, 2.2, 2.8) + " " + ellipse(26.5, 67, 1.6, 2) + " " + ellipse(70.5, 67, 1.6, 2), fill: "#ffffff", opacity: 0.8 },
    ],
  },
  kenteCrown: {
    id: "kenteCrown", label: "Kente crown",
    clips: [{ id: "shape", d: `${CROWN} ${CROWN_BAND}` }],
    gradients: [{ id: "sheen", kind: "linear", x1: 0, y1: 0, x2: 0, y2: 1, stops: [{ at: 0, color: "#ffffff", opacity: 0.35 }, { at: 0.5, color: "#ffffff", opacity: 0 }, { at: 1, color: "#000000", opacity: 0.25 }] }],
    layers: [
      ...bands([10, 6, 10, 6, 2], -12).map((d, i) => ({ d, fill: KENTE[i % KENTE.length], clip: "shape" })),
      ...bands([3, 14], 78).map((d, i) => ({ d, fill: i % 2 ? "none" : "#111111", opacity: 0.35, clip: "shape" })),
      { d: `${CROWN} ${CROWN_BAND}`, fill: "url(#sheen)" },
      { d: CROWN, fill: "none", stroke: "#3a2600", width: 2.5 },
      { d: CROWN_BAND, fill: "none", stroke: "#3a2600", width: 2.5 },
      { d: [circle(6, 28, 5), circle(38, 16, 5), circle(62, 16, 5), circle(94, 28, 5)].join(" "), fill: "#ffd76a", stroke: "#6b4a00", width: 1.5 },
    ],
  },
  ember: {
    id: "ember", label: "Ember", tinted: true,
    gradients: [
      { id: "outer", kind: "radial", cx: 0.5, cy: 0.72, r: 0.78, stops: [{ at: 0, color: "#ffd76a" }, { at: 0.4, color: "#ff8a3d" }, { at: 0.8, color: "$a" }, { at: 1, color: "$a", opacity: 0.75 }] },
      { id: "core", kind: "radial", cx: 0.5, cy: 0.75, r: 0.55, stops: [{ at: 0, color: "#ffffff" }, { at: 0.5, color: "#fff4c2" }, { at: 1, color: "#ffd76a", opacity: 0.4 }] },
    ],
    layers: [{ d: FLAME, fill: "url(#outer)" }, { d: FLAME_CORE, fill: "url(#core)" }],
  },
  petal: {
    id: "petal", label: "Sakura petal",
    gradients: [{ id: "g", kind: "radial", cx: 0.5, cy: 0.85, r: 0.85, stops: [{ at: 0, color: "#fff8fb" }, { at: 0.45, color: "#ffc2e0" }, { at: 1, color: "#e05a8a" }] }],
    layers: [
      { d: PETAL, fill: "url(#g)" },
      { d: "M50 92 C48 70 48 50 50 30", stroke: "#e05a8a", width: 2, fill: "none", opacity: 0.45 },
      { d: "M30 30 C36 22 44 22 48 30", stroke: "#ffffff", width: 3, fill: "none", opacity: 0.5 },
    ],
  },
  blossom: {
    id: "blossom", label: "Sakura blossom",
    gradients: [{ id: "g", kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [{ at: 0, color: "#ffffff" }, { at: 0.35, color: "#ffd6ea" }, { at: 1, color: "#e9779f" }] }],
    layers: [
      { d: repeatAround(BLOSSOM_PETAL, 5), fill: "url(#g)", stroke: "#d2557f", width: 1, opacity: 0.98 },
      { d: repeatAround("M50 50 L50 34", 5, 36), stroke: "#c94a77", width: 1.6, fill: "none", opacity: 0.8 },
      { d: repeatAround(circle(50, 33, 2.4), 5, 36), fill: "#ffd76a" },
      { d: circle(50, 50, 6), fill: "#ffcf5a", stroke: "#d4a843", width: 1 },
    ],
  },
  bolt: {
    id: "bolt", label: "Lightning", tinted: true,
    gradients: [{ id: "g", kind: "linear", x1: 0.3, y1: 0, x2: 0.7, y2: 1, stops: [{ at: 0, color: "#ffffff" }, { at: 0.4, color: "#fff4a8" }, { at: 1, color: "$a" }] }],
    layers: [
      { d: BOLT, fill: "none", stroke: "$a", width: 10, opacity: 0.35 },
      { d: BOLT, fill: "url(#g)", stroke: "#ffffff", width: 1.5 },
    ],
  },
  drum: {
    id: "drum", label: "Talking drum",
    gradients: [
      { id: "wood", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ at: 0, color: "#5a2a0c" }, { at: 0.35, color: "#b8642a" }, { at: 0.55, color: "#e0a060" }, { at: 1, color: "#4a2008" }] },
      { id: "skin", kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [{ at: 0, color: "#fff2d6" }, { at: 1, color: "#d9b27a" }] },
    ],
    layers: [
      { d: "M20 16 C38 22 62 22 80 16 L62 50 L80 84 C62 78 38 78 20 84 L38 50Z", fill: "url(#wood)", stroke: "#3a1606", width: 2 },
      { d: "M20 16 L38 84 M32 19 L48 80 M44 21 L56 80 M56 21 L44 80 M68 19 L52 80 M80 16 L62 84 M20 84 L38 16 M80 84 L62 16", stroke: "#f2dfb4", width: 1.6, fill: "none", opacity: 0.85 },
      { d: "M38 50 L62 50", stroke: "#c0392b", width: 5, fill: "none" },
      { d: ellipse(50, 16, 30, 7), fill: "url(#skin)", stroke: "#3a1606", width: 2 },
      { d: ellipse(50, 84, 30, 7), fill: "#c99a5e", stroke: "#3a1606", width: 2 },
      { d: "M62 50 C72 46 84 50 92 60", stroke: "#f2dfb4", width: 2.5, fill: "none" },
    ],
  },
  /** The head of the dragon that flies across the screen; the body is drawn from `dragonScale`. */
  dragon: {
    id: "dragon", label: "Dragon",
    gradients: [
      { id: "skin", kind: "linear", x1: 0, y1: 0, x2: 0, y2: 1, stops: [{ at: 0, color: "#7dffd6" }, { at: 0.45, color: "#1fb38a" }, { at: 1, color: "#0b4f40" }] },
      { id: "horn", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#fff4c2" }, { at: 1, color: "#b8860b" }] },
    ],
    layers: [
      { d: "M42 34 C34 18 22 8 4 4 C16 14 24 24 28 38Z", fill: "url(#horn)", stroke: "#6b4a00", width: 1.5 },
      { d: "M34 38 C28 28 18 22 6 22 C16 28 22 34 24 42Z", fill: "url(#horn)", stroke: "#6b4a00", width: 1.5, opacity: 0.9 },
      { d: "M6 52 C10 38 24 30 40 30 C50 30 58 32 66 30 C78 28 90 32 97 42 C92 44 88 46 86 48 C90 50 92 54 92 58 L76 58 C72 66 62 72 48 72 C34 74 18 66 6 52Z", fill: "url(#skin)", stroke: "#06372c", width: 2 },
      { d: "M6 52 C18 60 30 64 44 64 C56 64 66 60 76 58 L92 58 C90 64 84 70 74 72 C60 76 44 78 30 74 C20 70 12 62 6 52Z", fill: "#0b4f40", opacity: 0.55 },
      { d: "M48 72 L54 80 L58 72 L64 80 L68 70", fill: "none", stroke: "#fff4c2", width: 2.5 },
      { d: "M14 44 L4 34 L18 40 L10 26 L24 36 L22 22 L32 34", fill: "#ffd76a", stroke: "#8a6014", width: 1.2 },
      { d: ellipse(62, 40, 6, 5), fill: "#ffd76a", stroke: "#06372c", width: 1.5 },
      { d: ellipse(63, 40, 2, 4), fill: "#1a0f00" },
      { d: "M92 50 C98 56 98 66 90 72 C96 66 94 58 88 54", fill: "none", stroke: "#fff4c2", width: 2 },
      { d: "M88 58 C96 70 92 84 80 90", fill: "none", stroke: "#fff4c2", width: 1.8, opacity: 0.85 },
      { d: "M40 36 C48 34 56 36 60 40", fill: "none", stroke: "#ffffff", width: 2.5, opacity: 0.45 },
    ],
  },
  /** One plate of the dragon's body, with its dorsal fin. */
  dragonScale: {
    id: "dragonScale", label: "Dragon scale",
    gradients: [
      { id: "skin", kind: "linear", x1: 0, y1: 0, x2: 0, y2: 1, stops: [{ at: 0, color: "#7dffd6" }, { at: 0.5, color: "#1fb38a" }, { at: 1, color: "#0b4f40" }] },
      { id: "fin", kind: "linear", x1: 0, y1: 1, x2: 0, y2: 0, stops: [{ at: 0, color: "#d4a843" }, { at: 1, color: "#fff4c2" }] },
    ],
    layers: [
      { d: "M30 34 L50 6 L70 34Z", fill: "url(#fin)", stroke: "#8a6014", width: 1.5 },
      { d: ellipse(50, 56, 42, 26), fill: "url(#skin)", stroke: "#06372c", width: 2 },
      { d: "M18 56 C30 70 70 70 82 56 C72 76 28 76 18 56Z", fill: "#ffe9a8", opacity: 0.7 },
      { d: "M30 46 C40 40 60 40 70 46", fill: "none", stroke: "#ffffff", width: 3, opacity: 0.45 },
    ],
  },
  snowflake: {
    id: "snowflake", label: "Snowflake",
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#ffffff" }, { at: 1, color: "#9fd4ff" }] }],
    layers: [
      { d: repeatAround(SNOW_ARM, 6), stroke: "#9fd4ff", width: 9, fill: "none", opacity: 0.3 },
      { d: repeatAround(SNOW_ARM, 6), stroke: "url(#g)", width: 4.5, fill: "none" },
      { d: repeatAround("M50 50 L50 42", 6, 30), stroke: "#ffffff", width: 6, fill: "none" },
    ],
  },
  gift: {
    id: "gift", label: "Gift box",
    gradients: [
      { id: "box", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#ff5a5a" }, { at: 1, color: "#8a1020" }] },
      gold("ribbon", [0, 0, 1, 0]),
    ],
    layers: [
      { d: "M14 44 L86 44 L86 94 L14 94Z", fill: "url(#box)", stroke: "#5a0a14", width: 2 },
      { d: "M8 30 L92 30 L92 46 L8 46Z", fill: "#e0303a", stroke: "#5a0a14", width: 2 },
      { d: "M43 30 L57 30 L57 94 L43 94Z", fill: "url(#ribbon)" },
      { d: "M50 30 C40 10 18 12 24 24 C28 32 42 32 50 30Z M50 30 C60 10 82 12 76 24 C72 32 58 32 50 30Z", fill: "url(#ribbon)", stroke: "#8a6014", width: 1.5 },
      { d: "M18 48 L30 48 L30 90 L18 90Z", fill: "#ffffff", opacity: 0.15 },
    ],
  },
  bell: {
    id: "bell", label: "Bell",
    gradients: [gold()],
    layers: [
      { d: "M50 10 C30 10 22 28 22 50 C22 64 16 72 10 78 L90 78 C84 72 78 64 78 50 C78 28 70 10 50 10Z", fill: "url(#gold)", stroke: "#6b4a00", width: 2 },
      { d: "M8 76 L92 76 L92 84 L8 84Z", fill: "#d4a843", stroke: "#6b4a00", width: 2 },
      { d: circle(50, 90, 7), fill: "#b8860b", stroke: "#6b4a00", width: 1.5 },
      { d: "M34 24 C30 34 30 48 30 60", fill: "none", stroke: "#ffffff", width: 4, opacity: 0.45 },
      { d: "M50 12 C40 2 26 6 32 14 C36 18 44 16 50 12Z M50 12 C60 2 74 6 68 14 C64 18 56 16 50 12Z", fill: "#c0392b", stroke: "#6b1010", width: 1.5 },
    ],
  },
  tree: {
    id: "tree", label: "Christmas tree",
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#3fd07a" }, { at: 1, color: "#0e5a30" }] }],
    layers: [
      { d: "M44 82 L56 82 L56 96 L44 96Z", fill: "#7a4b2a" },
      { d: "M50 14 L84 84 L16 84Z", fill: "url(#g)", stroke: "#0a3d20", width: 2 },
      { d: "M50 14 L74 56 L26 56Z", fill: "#2fb866", opacity: 0.6 },
      { d: "M28 66 C42 72 58 60 72 64", fill: "none", stroke: "#ffd76a", width: 2.5 },
      { d: "M34 46 C44 50 56 42 64 44", fill: "none", stroke: "#ffd76a", width: 2.5 },
      { d: [circle(36, 72, 3.5), circle(62, 76, 3.5), circle(46, 58, 3), circle(58, 50, 3)].join(" "), fill: "#ff3b3b" },
      { d: [circle(52, 70, 3), circle(40, 50, 3)].join(" "), fill: "#4da3ff" },
      { d: place(STAR, 0.26, 37, 0), fill: "#ffd76a", stroke: "#b8860b", width: 1 },
    ],
  },
  sleigh: {
    id: "sleigh", label: "Sleigh",
    gradients: [{ id: "body", kind: "linear", x1: 0, y1: 0, x2: 0, y2: 1, stops: [{ at: 0, color: "#ff5a5a" }, { at: 1, color: "#8a1020" }] }, gold()],
    layers: [
      { d: "M4 86 C20 94 60 94 82 86 C92 82 96 74 92 68", fill: "none", stroke: "url(#gold)", width: 5 },
      { d: "M24 78 L22 88 M62 78 L64 88", stroke: "url(#gold)", width: 4, fill: "none" },
      { d: "M14 40 C14 58 18 72 30 78 L78 78 C86 72 88 60 86 50 L56 50 C50 50 46 46 44 40Z", fill: "url(#body)", stroke: "#5a0a14", width: 2 },
      { d: "M14 40 C10 30 12 22 20 22 C26 22 28 30 24 34", fill: "none", stroke: "url(#gold)", width: 4 },
      { d: "M30 70 L78 70", stroke: "url(#gold)", width: 3, fill: "none" },
      { d: "M46 50 C40 36 48 22 62 20 C76 18 88 30 84 50Z", fill: "#1f8a4c", stroke: "#0a3d20", width: 1.5 },
      { d: "M56 22 C60 16 66 16 68 20", fill: "none", stroke: "url(#gold)", width: 3 },
      { d: "M52 30 C58 26 66 26 72 30", fill: "none", stroke: "#ffffff", width: 2.5, opacity: 0.35 },
    ],
  },
  hat: {
    id: "hat", label: "Festive hat",
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#ff5a5a" }, { at: 1, color: "#8a1020" }] }],
    layers: [
      { d: "M14 76 C20 46 42 18 70 14 C82 12 90 20 92 34 C84 26 74 28 70 40 C66 52 72 66 82 76Z", fill: "url(#g)", stroke: "#5a0a14", width: 2 },
      { d: "M8 70 C30 64 64 64 90 70 L90 88 C64 82 30 82 8 88Z", fill: "#fffaf2", stroke: "#d8cbb8", width: 1.5 },
      { d: circle(91, 38, 9), fill: "#fffaf2", stroke: "#d8cbb8", width: 1.5 },
    ],
  },
  heart: {
    id: "heart", label: "Heart", tinted: true,
    gradients: [{ id: "g", kind: "radial", cx: 0.35, cy: 0.3, r: 0.8, stops: [{ at: 0, color: "#ffffff" }, { at: 0.25, color: "$a" }, { at: 1, color: "$b" }] }],
    layers: [{ d: HEART, fill: "url(#g)" }, { d: "M22 24 C28 16 38 18 40 26", fill: "none", stroke: "#ffffff", width: 4, opacity: 0.55 }],
  },
  moon: {
    id: "moon", label: "Moon",
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#fffbe8" }, { at: 1, color: "#d9c27a" }] }],
    layers: [{ d: MOON, fill: "url(#g)" }, { d: [circle(40, 60, 4), circle(52, 80, 3)].join(" "), fill: "#c9b064", opacity: 0.5 }],
  },
  sun: {
    id: "sun", label: "Sun",
    gradients: [{ id: "g", kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [{ at: 0, color: "#fffbe8" }, { at: 0.6, color: "#ffd76a" }, { at: 1, color: "#ff8a3d" }] }],
    layers: [
      { d: repeatAround("M50 4 L56 20 L44 20Z", 12), fill: "#ffb84d" },
      { d: circle(50, 50, 26), fill: "url(#g)" },
    ],
  },
  note: {
    id: "note", label: "Music note", tinted: true,
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#ffffff" }, { at: 0.3, color: "$a" }, { at: 1, color: "$b" }] }],
    layers: [{ d: NOTE, fill: "url(#g)" }],
  },
  gem: {
    id: "gem", label: "Gem", tinted: true,
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#ffffff" }, { at: 0.35, color: "$a" }, { at: 1, color: "$b" }] }],
    layers: [
      { d: GEM, fill: "url(#g)" },
      { d: "M24 12 L36 38 L50 12 L64 38 L76 12 M4 38 L96 38 M36 38 L50 96 L64 38", fill: "none", stroke: "#ffffff", width: 1.5, opacity: 0.6 },
      { d: "M24 12 L50 12 L36 38 L4 38Z", fill: "#ffffff", opacity: 0.35 },
    ],
  },
  leaf: {
    id: "leaf", label: "Leaf",
    gradients: [{ id: "g", kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ at: 0, color: "#9cf5b8" }, { at: 1, color: "#1f8a4c" }] }],
    layers: [{ d: LEAF, fill: "url(#g)" }, { d: "M50 92 L50 14 M50 40 L34 28 M50 40 L66 28 M50 60 L32 46 M50 60 L68 46", fill: "none", stroke: "#0e5a30", width: 2, opacity: 0.6 }],
  },
};
export type FxSpriteId = keyof typeof FX_SPRITES;

/** Shapes creators can scatter in their packs (the dragon, sleigh and festive set stay official). */
const SPARK_SPRITE = FX_SPRITES.spark as FxSpriteDef;

export const CREATOR_FX_SPRITES = ["spark", "sparkle", "star", "coin", "crown", "ember", "petal", "blossom", "bolt", "heart", "moon", "sun", "note", "gem", "leaf", "snowflake"] as const;
export type CreatorFxSprite = (typeof CREATOR_FX_SPRITES)[number];

export function isCreatorFxSprite(value: unknown): value is CreatorFxSprite {
  return typeof value === "string" && (CREATOR_FX_SPRITES as readonly string[]).includes(value);
}

/** Emoji and glyphs that older records stored, mapped to the drawing that replaced them. */
const LEGACY: Record<string, FxSpriteId> = {
  "👑": "crown", "🪙": "coin", "💰": "coin", "✨": "sparkle", "✦": "spark", "✧": "spark", "•": "ember",
  "★": "star", "⭐": "star", "🌟": "star", "🌸": "petal", "🌺": "blossom", "✿": "blossom", "❀": "blossom",
  "💮": "blossom", "⚡": "bolt", "🥁": "drum", "🐉": "dragon", "🐲": "dragon", "❄️": "snowflake", "❄": "snowflake",
  "🎁": "gift", "🔔": "bell", "🎄": "tree", "🛷": "sleigh", "🎅": "hat", "♥": "heart", "❤️": "heart", "❤": "heart",
  "💖": "heart", "💕": "heart", "💗": "heart", "♪": "note", "🎵": "note", "🎶": "note", "☾": "moon", "🌙": "moon",
  "☀": "sun", "☀️": "sun", "🔥": "ember", "💎": "gem", "🍃": "leaf", "🌿": "leaf", "🍀": "leaf",
};

/** The drawing to use for a stored token: a sprite id, or an emoji from an older record. */
export function fxSpriteFor(token: string | null | undefined): FxSpriteDef {
  const legacy = token ? LEGACY[token] ?? LEGACY[token.replace(/\uFE0F/g, "")] : undefined;
  return (token ? FX_SPRITES[token] : undefined) ?? (legacy ? FX_SPRITES[legacy] : undefined) ?? SPARK_SPRITE;
}

/** Resolve "$a" / "$b" to the wearer's colours. */
export function fxColor(color: string, a: string, b: string): string {
  return color === "$a" ? a : color === "$b" ? b : color;
}

/**
 * A jagged lightning strike from the top of a box to the bottom, for the thunder entrance.
 * Deterministic for a given seed, so a strike looks the same on every render.
 */
export function lightningPath(seed: number, width = 100, height = 300, segments = 9): string {
  const rand = (i: number) => { const x = Math.sin((seed + 1) * 12.9898 + i * 78.233) * 43758.5453; return x - Math.floor(x); };
  let x = width / 2;
  const pts = [`M${round(x)} 0`];
  for (let i = 1; i <= segments; i++) {
    x = Math.max(8, Math.min(width - 8, x + (rand(i) - 0.5) * width * 0.55));
    pts.push(`L${round(x)} ${round((height / segments) * i)}`);
  }
  return pts.join(" ");
}

/** A short side branch off a strike. */
export function lightningBranch(seed: number, width = 100, height = 300): string {
  const rand = (i: number) => { const x = Math.sin((seed + 7) * 12.9898 + i * 78.233) * 43758.5453; return x - Math.floor(x); };
  const y0 = height * (0.25 + rand(1) * 0.3), x0 = width / 2 + (rand(2) - 0.5) * width * 0.4;
  const dir = rand(3) > 0.5 ? 1 : -1;
  return `M${round(x0)} ${round(y0)} L${round(x0 + dir * width * 0.18)} ${round(y0 + height * 0.08)} L${round(x0 + dir * width * 0.12)} ${round(y0 + height * 0.14)} L${round(x0 + dir * width * 0.32)} ${round(y0 + height * 0.24)}`;
}
