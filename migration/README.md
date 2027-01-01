# Moving from Sanity to EmDash

The plan, and the decisions taken, are in [`docs/emdash-migration-plan.md`](../docs/emdash-migration-plan.md).
This is how to run it. Everything here happens on this machine until the last section; nothing
writes to Sanity at any point.

Use Node 22.16 or newer (`nvm use`).

## What is in this folder

| File            | What it is                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `seed.json`     | The content model: stories, photos, countries, leftovers, and the four blocks a story is made of. Used locally only. |
| `data/`         | Not committed. The export from Sanity, the reshaped content, and a note of what has been loaded.                     |
| `callum.emdash` | Not committed. The checked local site packed into one file, for production.                                          |

## 1. Copy everything out of Sanity

```bash
npx sanity login
```

```bash
npm run migrate:export
```

Sanity only hands out an untouched original to a signed-in request, which is why the sign-in is
needed. Each file is checked against Sanity's own checksum. To rehearse without signing in, use
`npm run migrate:export:stand-in`, which fetches recompressed copies with the camera data removed.
They are fine for a rehearsal and must never be used for the real import; the load step refuses
them unless told otherwise.

## 2. Reshape it for EmDash

```bash
npm run migrate:transform
```

Reads the export and the approved rows of `photo-details-draft.csv` (a `y` in the Approve column).
It prints a report of counts and a list of anything it could not map, which should be empty.

## 3. Load it into a local EmDash site

```bash
cp migration/seed.json .emdash/seed.json
```

```bash
npm run dev:astro
```

Open `http://localhost:4322/_emdash/api/setup/dev-bypass?content=0` once, then in another terminal:

```bash
npm run migrate:load
```

It notes what it has made in `data/state.json`, so a second run adds nothing twice. To start over,
stop the dev server and delete `.wrangler/state` and `migration/data/state.json`.

## 4. Check it

```bash
npm run migrate:verify
```

Compares what is in EmDash with the report from step 2, and each stored photo with the original's
checksum. Then look at the pages listed in section 5 of the plan.

## 5. Production

Done on 1 January 2027:

- R2 bucket `callum-media`, D1 database `callum` and a KV namespace for sign-in sessions, all in the wrux account.
- A new Worker, `callum-emdash`, at `https://preview.callum.co.uk`, deployed with an empty database
  (`npm run deploy:bootstrap`). The live site's Worker, `callum`, is untouched.
- The checked local site packed into `migration/callum.emdash` with
  `npx emdash site export --url http://localhost:4322 --output migration/callum.emdash`.

- An admin account with a passkey, created on the preview.
- The content and photos, copied in **without** EmDash's own site import. That import checks every
  photo inside the Worker, and the account is on the Workers Free plan, whose processing-time limit
  stops it part way (221 of 264 files). Instead:
  - `node scripts/migrate/copy-media.mjs` put the 250 originals straight into the bucket under the
    names the local site gave them;
  - `node scripts/migrate/copy-sql.mjs <local .sqlite> <admin user id>` wrote the local site's content
    as `migration/data/content.sql`, leaving users, passkeys and settings alone, and
    `npx wrangler d1 execute callum --remote --file migration/data/content.sql` applied it.
    The counts on the preview match the local site: 16 stories, 240 photos, 19 countries, 13 leftovers,
    250 library items.
- A full build from the preview's database (`MEDIA_ORIGIN=https://preview.callum.co.uk npx astro build`,
  11 minutes, nearly all of it fetching originals) deployed to the preview: 516 pages.

- **Cutover, 1 January 2027:** `callum.co.uk` was attached to the `callum-emdash` Worker and now serves
  the EmDash site. The old `callum` Worker still exists with its last Sanity-built deployment; moving
  the domain back to it in the Cloudflare dashboard is the way back. `www` still redirects to the apex
  as before.

  `wrangler deploy` reads `dist/server/wrangler.json`, which is written at build time, so a change to
  `routes` in `wrangler.jsonc` only takes effect after a rebuild.

- **Deploys from GitHub:** the `callum` Worker was already connected to this repository through
  Cloudflare's Workers Builds. Every push to `main` is built by Cloudflare (about 14 minutes, reading
  the live database and fetching the photos itself) and deployed to `callum`, which now holds
  `callum.co.uk`. Nothing needs running from this machine.

  A change made in the EmDash admin does not start a build. Until a deploy hook is added, push a
  commit or press "Retry build" in the Cloudflare dashboard after publishing.

Still to do:

1. Delete the `callum-emdash` Worker and the `preview.callum.co.uk` address; they were only needed for
   the move.
2. The Sanity-built site is no longer the `callum` Worker's current version. It is still in that
   Worker's version history, and the Sanity project is untouched.
3. Remove the Sanity code and packages from the repo.

On the Free plan, expect the admin to struggle with large photo uploads for the same reason the
import did. Workers Paid removes the limit.

Two things that caught the first run out:

- `.emdash/seed.json` wins over `seed/seed.json`. Delete it before any build that will be deployed,
  or the deployed site is created with collections and the import refuses it.
- The local database file is named after the database id in `wrangler.jsonc`. Adding the id after the
  first deploy made local development start from an empty database; the loaded one was still in
  `.wrangler/state/v3/d1/` under its old name and was copied across.
