# Free library imports

Free works we can legally host and read **inside IleOtaku** (no redirects).
Every importer is a dry run by default and is started by hand from the
**Firebase release operations** workflow. The write operations need
`CONFIRM-ILEOTAKU-PRODUCTION`. Nothing is uploaded to paid storage: images and
videos are hotlinked from the source, as Pepper&Carrot already is.

| Operation (dry run → write) | What it adds | Source and rule |
| --- | --- | --- |
| `world-classics-dry-run` → `import-world-classics` | Prose: African and diaspora folktales and memoirs, Japanese and Korean tales, popular adventure, fantasy and horror (`WORLD_SHELF` in `scripts/classics-catalog.cjs`) | Project Gutenberg. Each title is matched by title **and** author in Gutenberg's own catalog. Every author must have died before 1956 (life + 70). Text must be clean and the book must have a cover. |
| `pd-comics-dry-run` → `import-pd-comics` | Comics and early manga: Little Nemo, Dream of the Rarebit Fiend, Little Sammy Sneeze, Krazy Kat (to 1930), Hokusai Manga, Chōjū-giga, Kitazawa Rakuten, Okamoto Ippei (`CATALOG` in `scripts/import-public-domain-comics.cjs`) | Wikimedia Commons. Only pages Commons marks **public domain or CC0**, at least 900 px, dated within the work's years. Photos, murals and merchandise are excluded. Creators are past life + 70. |
| `ai-shorts-dry-run` → `import-ai-shorts` | AI Shorts feed posts by the curator account **IleOtaku Picks** (`@ileotakupicks`) | Wikimedia Commons "AI-generated videos". Only public domain, CC0, CC BY or CC BY-SA; 2–180 seconds. Deepfakes, animated photos of real people and titles naming real people are excluded. Each caption names the maker, the license and the source. |

All imports are create-only: re-running skips works and posts that already exist.

## Reviewing AI shorts before they go live

`ai-shorts-dry-run` prints every candidate, with its license, maker, length
and the exact video URL. To leave any of them out, paste their Commons titles
into the workflow's **exclude** box, separated by `|`, and use the same list
for `import-ai-shorts`. For example: `File:A.webm|File:B.webm`.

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

## Content notes

Some early-1900s comics contain racial caricatures typical of their time.
Little Nemo is one: the character Impie. Affected works carry a
`contentNote` that is shown in their description. Admins can hide a work at
any time with the usual series tools.
