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

Still to do, in order (section 5 of the plan, steps 14 and 15):

1. Open `https://preview.callum.co.uk/_emdash/admin` and create the admin account with a passkey.
   Until this is done the set-up page is open to anyone who finds the address.
2. `npx emdash login --url https://preview.callum.co.uk`, then
   `npx emdash site import migration/callum.emdash --url https://preview.callum.co.uk --analyze`,
   read what it prints, and run it again with `--plan <digest> --confirm`.
3. `MEDIA_ORIGIN=https://preview.callum.co.uk npm run deploy` builds every page with photos fetched
   from the preview. Check the preview against the live site.
4. Cutover: put `callum.co.uk` and `www` in `routes` in `wrangler.jsonc`, deploy, then deploy once
   more without `MEDIA_ORIGIN`. Finally drop the preview route and the `EMDASH_ALLOWED_ORIGINS` variable.

Two things that caught the first run out:

- `.emdash/seed.json` wins over `seed/seed.json`. Delete it before any build that will be deployed,
  or the deployed site is created with collections and the import refuses it.
- The local database file is named after the database id in `wrangler.jsonc`. Adding the id after the
  first deploy made local development start from an empty database; the loaded one was still in
  `.wrangler/state/v3/d1/` under its old name and was copied across.
