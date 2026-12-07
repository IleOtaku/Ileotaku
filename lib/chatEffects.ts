/**
 * Chat word effects: say the magic words in a DM and the screen answers (for both of you).
 * Nobody is told these exist; people find them. Pure and client-safe.
 */
export interface ChatEffect {
  id: string;
  /** Lower-case phrases matched on word boundaries. */
  words: string[];
  emojis: string[];
}

export const CHAT_EFFECTS: readonly ChatEffect[] = [
  { id: "confetti", words: ["congrats", "congratulations", "omedetou", "omedeto", "e ku oriire", "ẹ kú oríire"], emojis: ["🎉", "🎊", "✨"] },
  { id: "birthday", words: ["happy birthday", "hbd", "otanjoubi omedetou"], emojis: ["🎂", "🎈", "🎁"] },
  { id: "love", words: ["i love you", "love you", "daisuki", "aishiteru", "mo nifẹ ẹ", "mo nife e"], emojis: ["❤️", "💖", "💕"] },
  { id: "jollof", words: ["jollof"], emojis: ["🍛", "🌶️", "🍗"] },
  { id: "dattebayo", words: ["dattebayo", "believe it"], emojis: ["🍥", "🦊", "🍜"] },
  { id: "kamehameha", words: ["kamehameha"], emojis: ["💥", "⚡", "🌀"] },
  { id: "plusultra", words: ["plus ultra"], emojis: ["💪", "🔥", "✊"] },
  { id: "oshey", words: ["oshey", "osheey", "oshe baddest", "na you biko"], emojis: ["🙌", "👏", "🔥"] },
  { id: "goodnight", words: ["good night", "goodnight", "oyasumi", "o da aro"], emojis: ["🌙", "⭐", "💤"] },
  { id: "payday", words: ["payday", "credit alert", "alert don land", "i got paid"], emojis: ["💸", "🪙", "💰"] },
  { id: "snow", words: ["merry christmas", "happy holidays", "happy new year"], emojis: ["❄️", "🎄", "✨"] },
];

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const MATCHERS = CHAT_EFFECTS.map((e) => ({
  effect: e,
  re: new RegExp(`(^|[^\\p{L}\\p{N}])(${e.words.map(escape).join("|")})(?=$|[^\\p{L}\\p{N}])`, "iu"),
}));

/** The effect a message triggers, if any (short messages only, so pasted essays don't). */
export function chatEffectFor(text: unknown): ChatEffect | null {
  if (typeof text !== "string" || text.length > 280) return null;
  for (const m of MATCHERS) if (m.re.test(text)) return m.effect;
  return null;
}
