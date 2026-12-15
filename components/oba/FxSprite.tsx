import { useId, type CSSProperties } from "react";
import { fxColor, fxSpriteFor, type FxGradient, type FxSpriteDef } from "@/lib/fxArt";

/**
 * One piece of Ileotaku's own effect art (lib/fxArt.ts) as inline SVG: a crown, coin, spark,
 * ember, petal, bolt, drum, dragon... `token` may also be an emoji stored by an older record; it is
 * drawn as the sprite that replaced it, never as the emoji. Sized in em by default, so it follows
 * the font size of whatever it sits in.
 */
export function FxSprite({ token, sprite, size = "1em", accent = "#d4a843", second, className, style, title }: {
  token?: string | null;
  sprite?: FxSpriteDef;
  size?: number | string;
  accent?: string;
  second?: string;
  className?: string;
  style?: CSSProperties;
  title?: string;
}) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const def = sprite ?? fxSpriteFor(token);
  const b = second ?? accent;
  const ref = (paint: string | undefined) => {
    if (!paint) return undefined;
    const m = /^url\(#(.+)\)$/.exec(paint);
    return m ? `url(#${uid}${m[1]})` : fxColor(paint, accent, b);
  };
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} style={{ overflow: "visible", ...style }}
      role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      {(def.gradients?.length || def.clips?.length) ? (
        <defs>
          {def.gradients?.map((g) => <Gradient key={g.id} g={g} id={`${uid}${g.id}`} a={accent} b={b} />)}
          {def.clips?.map((c) => <clipPath key={c.id} id={`${uid}${c.id}`}><path d={c.d} /></clipPath>)}
        </defs>
      ) : null}
      {def.layers.map((l, i) => (
        <path key={i} d={l.d} fill={ref(l.fill) ?? "none"} stroke={ref(l.stroke)} strokeWidth={l.width}
          strokeLinecap="round" strokeLinejoin="round" opacity={l.opacity}
          clipPath={l.clip ? `url(#${uid}${l.clip})` : undefined} />
      ))}
    </svg>
  );
}

function Gradient({ g, id, a, b }: { g: FxGradient; id: string; a: string; b: string }) {
  const stops = g.stops.map((s, i) => <stop key={i} offset={s.at} stopColor={fxColor(s.color, a, b)} stopOpacity={s.opacity ?? 1} />);
  return g.kind === "linear"
    ? <linearGradient id={id} x1={g.x1 ?? 0} y1={g.y1 ?? 0} x2={g.x2 ?? 1} y2={g.y2 ?? 1}>{stops}</linearGradient>
    : <radialGradient id={id} cx={g.cx ?? 0.5} cy={g.cy ?? 0.5} r={g.r ?? 0.5} fx={g.fx} fy={g.fy}>{stops}</radialGradient>;
}
