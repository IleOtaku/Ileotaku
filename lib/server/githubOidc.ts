import { createPublicKey, timingSafeEqual, verify, type JsonWebKey } from "node:crypto";

const ISSUER = "https://token.actions.githubusercontent.com";
type Claims = { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; iat?: number; repository?: string; ref?: string; workflow_ref?: string; event_name?: string };
let keys: { at: number; byKid: Map<string, JsonWebKey> } | null = null;

async function jwks(fetcher: typeof fetch, force = false) {
  if (!force && keys && Date.now() - keys.at < 3600_000) return keys.byKid;
  const response = await fetcher(ISSUER + "/.well-known/jwks", { cache: "no-store", signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error("GitHub keys unavailable.");
  const body = await response.json() as { keys?: Array<JsonWebKey & { kid?: string }> };
  keys = { at: Date.now(), byKid: new Map((body.keys ?? []).filter((k) => k.kid).map((k) => [k.kid!, k])) };
  return keys.byKid;
}
const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/**
 * Accepts only an OIDC token GitHub Actions minted for this repository's main-branch workflow
 * `workflow` (`.github/workflows/<file>`), for `audience`. No shared secret needs setting up.
 */
export async function verifyGithubWorkflow(token: string, opts: { repository: string; workflow: string; audience: string; now?: number; fetcher?: typeof fetch }) {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return false;
  try {
    const header = decode(h) as { alg?: string; kid?: string }, claims = decode(p) as Claims;
    if (header.alg !== "RS256" || !header.kid) return false;
    const fetcher = opts.fetcher ?? fetch;
    let jwk = (await jwks(fetcher)).get(header.kid);
    if (!jwk) jwk = (await jwks(fetcher, true)).get(header.kid); // GitHub rotated its keys.
    if (!jwk) return false;
    if (!verify("RSA-SHA256", Buffer.from(h + "." + p), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(s, "base64url"))) return false;
    const now = Math.floor((opts.now ?? Date.now()) / 1000), audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const repo = opts.repository.toLowerCase();
    return claims.iss === ISSUER && audiences.includes(opts.audience) &&
      typeof claims.exp === "number" && claims.exp > now && (claims.nbf ?? claims.iat ?? 0) <= now + 60 &&
      claims.repository?.toLowerCase() === repo && claims.ref === "refs/heads/main" &&
      !!claims.workflow_ref?.toLowerCase().startsWith(`${repo}/.github/workflows/${opts.workflow.toLowerCase()}@refs/heads/main`);
  } catch {
    return false;
  }
}

/** Constant-time check of an optional manual secret. */
export function bearerMatches(header: string, secret: string | undefined) {
  if (!secret) return false;
  const actual = Buffer.from(header), expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
