# Free library imports

Free works we can legally host and read **inside IleOtaku** (no redirects).
Every importer is a dry run by default and is started by hand from the
**Firebase release operations** workflow. The write operations need
`CONFIRM-ILEOTAKU-PRODUCTION`. Nothing is uploaded to paid storage: images and
videos are hotlinked from the source, as Pepper&Carrot already is.

| Operation (dry run → write) | What it adds | Source and rule |
| --- | --- | --- |
| `world-classics-dry-run` → `import-world-classics` | Prose: African and diaspora folktales and memoirs, Japanese and Korean tales, popular adventure, fantasy and horror (`WORLD_SHELF` in `scripts/classics-catalog.cjs`) | Project Gutenberg. Each title is matched by title **and** author in Gutenberg's own catalog. Every author must have died before 1956 (life + 70). Text must be clean and the book must have a cover. |
| `pd-comics-dry-run` → `import-pd-comics` | Comics and early manga: Little Nemo, Dream of the Rarebit Fiend, Little Sammy Sneeze, Krazy Kat (to 1930), Chōjū-giga, Kitazawa Rakuten, Okamoto Ippei (`CATALOG` in `scripts/import-public-domain-comics.cjs`) | Wikimedia Commons. Only pages Commons marks **public domain or CC0**, at least 900 px, dated within the work's years. Photos, murals and merchandise are excluded. Creators are past life + 70. |
| `ai-shorts-dry-run` → `import-ai-shorts` | AI Shorts feed posts by the curator account **IleOtaku Picks** (`@ileotakupicks`), **only the ones an admin picks** | Wikimedia Commons "AI-generated videos". Only public domain, CC0, CC BY or CC BY-SA; 2–180 seconds. Excluded: deepfakes, real people, politics, propaganda, religion, weapons and crime, judged by title and by the file's Commons categories. Each caption names the maker, the license and the source. |

All imports are create-only: re-running skips works and posts that already exist.

## Picking AI shorts (nothing is posted automatically)

`ai-shorts-dry-run` lists up to 40 candidates, at most two per maker. Each
line shows an id (`commons-ai-…`), the license, the maker, the length, its
Commons categories and the file page to watch it on. Watch the ones you like,
then run `import-ai-shorts` with their ids in the **ai_picks** box, separated
by commas. Only those are posted, and each must still pass every check.

Commons' AI-video pool is mixed. The first dry run surfaced an AI recreation
of a real murder victim, government propaganda cartoons and one uploader's
near-identical explainers. That is why publishing needs a person to pick.

The curator account is a plain reader account. It is not monetised, so it
cannot receive gifts or earnings, and downloads are turned off on its posts.

## What we cannot import

- **Wattpad** (and Webtoon, Tapas, etc.): stories belong to their authors, and
  the sites' terms forbid copying them. Instead, invite those writers to post
  their own work here.
- **Modern manga and manhwa**: all are under copyright, and no legally free
  catalogue exists that permits re-hosting. Scanlation sites and MangaDex are not
  licensed sources, and MangaDex's API is non-commercial.
- Any **NC (non-commercial)** or **ND (no-derivatives)** Creative Commons work.
  IleOtaku sells subscriptions and coins, so NC works are out.

## Selling imported series

Imported classics and open-licensed comics are free until an admin prices
them. In **Admin → Works → Approved**, the series card's pricing policy offers
**Make all free** or **Fixed price** (1–15 coins). Only super and sub admins can
set it. Creators can't, even if they somehow own a licensed work.

- Chapters 1–5 always stay free; the fixed price applies from chapter 6.
- Readers unlock with Purchased Coins or Platinum credits, like any paid
  chapter. Founders and admins read free.
- Nobody on Ileotaku wrote these works, so there is no creator share and no
  creator ledger entry. The money stays with the platform.
- Public domain and CC BY / BY-SA / CC0 / BY-ND works can be sold. A
  NonCommercial (NC) licence, or an open-licensed work with no stated licence,
  can't: the server refuses the price and the work stays free.
- Prices fail free: a bad stored price, or per-chapter prices left over from an
  import, never charge anyone. The Firestore rules lock chapters 6+ of a priced
  licensed series against direct reads, so the API is the only way in.

`lib/chapterPricing.ts` (`isLicensedWork`, `licenceAllowsSale`, `chapterPrice`)
holds the rules. They're tested in `scripts/test-licensed-pricing.cjs`.

## Content notes

Some early-1900s comics contain racial caricatures typical of their time.
Little Nemo is one: the character Impie. Affected works carry a
`contentNote` that is shown in their description. Admins can hide a work at
any time with the usual series tools.

## Removing an imported comic

`remove-pd-comic-dry-run` → `remove-pd-comic` (with `pd_work`, e.g. `pd-hokusai-manga`) runs `scripts/remove-pd-comic.cjs`. It only accepts ids listed in that script's `REMOVABLE` set **and** in the importer's `REMOVED_WORKS`, so a removed work can't be imported again, and it refuses any `publishedSeries` document that the public-domain importer didn't write. It deletes the series, its chapters, ratings, comments, bookmarks and analytics, readers' progress, subscriptions and history entries for it, and the id in their library and favourites. Hokusai Manga was removed this way in December 2026.

