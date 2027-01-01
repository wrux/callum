# The move from Sanity to EmDash

The site moved from Sanity to EmDash on 1 January 2027. The plan and the decisions taken are in
[`docs/emdash-migration-plan.md`](../docs/emdash-migration-plan.md). This is a short record of what
was done. Nothing was ever written to Sanity.

## What is in this folder

| File            | What it is                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `seed.json`     | The content model: stories, photos, countries, leftovers, and the four blocks a story is made of. Used locally only. |
| `data/`         | Not committed. The export from Sanity with all 250 original photos, and the working files from the move.             |
| `callum.emdash` | Not committed. The checked local site packed into one file.                                                          |

`data/` holds the only copy of the Sanity export outside Sanity itself. Keep it until the Sanity
project is closed and you are sure nothing is missing.

## What was done

1. Everything was copied out of Sanity's `staging` dataset (the live one) with a signed-in export,
   so each photo is the untouched original, checked against Sanity's own checksum.
2. The export was reshaped for EmDash and loaded into a local EmDash site, then checked: 16 stories,
   19 countries, 240 photo pages, 250 photo files byte for byte.
3. In Cloudflare (wrux account): R2 bucket `callum-media`, D1 database `callum`, a KV namespace for
   sign-in sessions, and the Worker `callum`, which serves `callum.co.uk` and is built from `main`.
4. EmDash's own site import ran out of CPU time on the Workers Free plan, so the photos were copied
   straight into the bucket and the content into the database by script.

The scripts that did this (`scripts/migrate/`) were removed once the move was finished. They are in
the git history, last present in commit `1bba50a`.

## Working on the site locally

`npm run dev` runs the site against a local database and bucket in `.wrangler/`. `npm run build`
reads the production database. To build from the local one, use `npm run build:local`.
