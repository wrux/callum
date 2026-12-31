# Moving callum.co.uk from Sanity to EmDash: the plan

Written 30 December 2026. This is a plan only. Nothing has been migrated, installed or changed.

Where a statement is marked **(inferred)** I am reasoning from what I read rather than from something I ran or saw in code. Section 11 lists what was checked and how.

## 1. Summary

**What changes.** The posts, countries and photos move out of Sanity and into EmDash, the CMS already running manhole.gallery. The photos move from Sanity's image service into a Cloudflare R2 bucket that belongs to the site. You edit at `callum.co.uk/_emdash/admin` instead of `callum.sanity.studio`. Visitors should see the same pages at the same addresses.

**What stays the same.** Every page is still a ready-made static file. The design, the hover prefetch and the page transitions are not touched. Article, photo and trip addresses do not change, so no redirects are needed.

**What it costs in effort.** Five pieces of work, sized in section 10. The large one is rewriting how every page reads its content and draws its photos, because 13 files talk to Sanity directly today. The content itself is small (16 posts, 240 photos, 19 countries) and moves by script.

**What could go wrong.**

- **Photo resizing moves from Sanity to the build.** Today Sanity makes each photo size when a visitor asks for it. Afterwards the build makes them all in advance, from 635 MB of originals. The first build will be slow and the choice of sizes needs care. This is the biggest risk (section 3).
- **A publish needs a deploy.** After saving in the admin you run `npm run deploy` to rebuild the pages, as on manhole.gallery. Sanity has the same limit today, so this is no worse, but it is not automatic.
- **The site stops being files only.** A Worker with a database, a bucket and a login page sits on the public domain. That needs the Workers Paid plan (manhole.gallery already needs it).
- **Details can be lost quietly** (a caption, a link, a focal point). Section 5 has the counts and the spot checks that catch this.

Nothing in Sanity is deleted or changed by this plan until you say so, and the current site stays deployable throughout (section 7).

## 2. The content model in EmDash

### What is in Sanity today (counted on 30 December, read only)

| Thing | Count |
| --- | --- |
| Posts | 16, all published, no drafts |
| Countries | 19, of which 14 are used by a post |
| Image files | 250 (249 JPEG, 1 PNG), 635 MB, largest 9.8 MB and 6000 px wide |
| Photos used in posts | 240 different photos in 254 places |
| Body blocks | 186: 81 text, 65 single image, 25 inline images, 15 galleries |
| Captions | 119: 61 on single images, 58 on the 173 images in rows and galleries |
| Photos with alt text | 34 |
| Photos with a title / a description | 31 / 13 |
| Photos with camera data / GPS | 32 / 9 |
| Uses with a focal point | 6, of which 4 are off-centre. No photo is cropped. |
| `place` and `takenOn` filled in | 0 |
| Other documents | 1 `author`, 2 `photograph` (no schema in this repo, not shown on the site) |

### Collections

Four things in EmDash: three collections and one body field made of blocks.

**`posts`** (address pattern `/article/{slug}`, with drafts, revisions, search and the SEO panel)

| Sanity (`src/sanity/schemas/documents/post.tsx`) | EmDash | Note |
| --- | --- | --- |
| `title` | `title`, string, required | |
| `slug.current` | the entry's slug | Addresses stay `/article/<slug>` |
| `mainImage` | `main_image`, image, required | |
| `mainImage.hotspot` | focal point on the photo in the media library | See "no equivalent" below |
| `mainImage.place`, `mainImage.takenOn` | on the photo's entry in `photos` | |
| `countries[]` | `countries`, a reference field on a `post_countries` relation | Same pattern as manhole's `post_locations` |
| `publishedAt` | the entry's own publish date | Set at import; EmDash's API accepts an original date |
| `_createdAt` | the entry's created date | Set at import |
| `excerpt` | `excerpt`, text | |
| `content[]` | `body`, a `blocks` field | Below |
| reading time (worked out in the Sanity query) | worked out in the page code | Same sum: characters ÷ 5 ÷ 180 |

**`countries`** (no pages of their own today)

| Sanity (`country.tsx`) | EmDash |
| --- | --- |
| `name` | `name`, string, required |
| `countryCode` | `country_code`, string, 2 letters |
| `slug.current` | the entry's slug |
| `description` | `description`, text (empty on all 19 today) |

**`photos`** (new: one entry per photo, address pattern `/photos/{slug}`)

Sanity has no photo document. A photo is an image file plus details attached wherever it is used. EmDash's media library holds only a file's alt text, caption, size, focal point and loading placeholder, with no room for a place, a date or camera details. So each photo gets its own entry.

| Today | EmDash `photos` field | Note |
| --- | --- | --- |
| Short id from the Sanity file id (`photoIdFromAsset`) | the entry's slug | Keeps `/photos/<id>` exactly as it is |
| the image file | `image`, image, required | Points at the same library item the posts use |
| title (caption, else file title, else alt, else file name) | `title`, string | Filled by the same fallback chain at import |
| `place` (new field) | `place`, string | |
| `takenOn` (new field), else the camera's date | `taken_on`, datetime | |
| camera lens (from EXIF) | `camera`, string | 32 photos |
| focal length, aperture, shutter, ISO (from EXIF) | `settings`, string | Stored as the finished line the page shows |
| GPS position | `latitude`, `longitude`, numbers | 9 photos |
| dominant colour | `placeholder_colour`, string | Sanity's colour, kept so the loading tint looks the same |
| Sanity file id | `sanity_asset_id`, string | For checking and for rollback; not shown |

Posts keep choosing photos straight from the media library. A page finds a photo's entry by matching the library item's id. A photo added to a post later with no `photos` entry still appears in the catalogue, with an address made from its library id and no place or date, so nothing breaks if you forget to make one.

### The four body blocks

EmDash has a `blocks` field: an ordered list of typed blocks, each type defined once in `blockTypes`, drawn with `<Blocks>` from `emdash/ui`. It is the direct match for the `content` array. Block names must be lower case with underscores.

| Sanity type (`src/sanity/schemas/types/`) | EmDash block | Fields |
| --- | --- | --- |
| `textBlock` | `text` | `content`: portableText |
| `imageBlock` | `image` | `image`: image, required. `caption`: string |
| `inlineImagesBlock` | `image_row` | `images`: repeater of `image` (required) and `caption` |
| `imageGalleryBlock` | `gallery` | `images`: repeater of `image` (required) and `caption` |

The text inside `textBlock` is Portable Text in both systems, so it is copied as it is. The posts use only normal paragraphs, `h2`, `h3` and links. The Sanity schema also allows `h4`, bullet lists, bold, italic and pictures inside text, and no post uses a list or a picture inside text. Each block keeps its `_key`, so anything that points at a heading still does.

### Where alt text lives

On the photo in the media library, one per photo, as in Sanity today (the media plugin's `altText`). EmDash also copies the alt into each place the photo is used. Whether editing it in the library later updates those copies is not something I could confirm from the code, so it is checked in the dry run. If it does not, the pages take alt text from the `photos` entry and that becomes the one place to edit it.

Captions stay where they are: on each use, in the block.

### Things with no equivalent, and what to do

| Sanity feature | In EmDash | What to do |
| --- | --- | --- |
| Hotspot per use (the same photo can have a different focal point in two places) | One focal point per photo | Fine: only 6 uses have one, 4 off-centre, none on a photo used twice with different values **(to confirm in the transform report)** |
| Crop | None | Nothing to move: no photo is cropped |
| Camera data and GPS read from the file on upload | Not read at all | Copied once into the `photos` entry at import. For new photos you type them in, or leave them blank. The original file keeps its own data in R2. |
| Dominant colour from a palette | An average colour, made on upload | Keep Sanity's colour in `placeholder_colour` for the 240; new photos use EmDash's |
| Tiny blurred preview (LQIP, a small picture) | A blurhash (a short code that draws a blur) | Use EmDash's. The reveal script in `BaseLayout.astro` looks for `img[data-x-lqip="true"]`, which comes from `astro-sanity-picture`, so it is rewritten for the new markup. |
| Resizing by address (`?w=800&fm=webp`) | Sizes made at build | Section 3 |
| File title (31) and description (13) from the media plugin | No such fields | Title goes into `photos.title`. Description is not shown anywhere today; it stays in the export archive only. |
| The date a document was last changed | Set by EmDash at import | Lost. It is only used to order two posts published at the same instant, which does not happen. |
| A date with no time (`takenOn`) | `datetime` only | Store midnight UTC and show the date |
| Queries that join across documents (GROQ) | One query per collection, joined in code | A new `src/lib/content.ts`, as manhole has |
| `seo` object type | Built-in SEO panel | No post has SEO data, nothing to move |
| Unsplash picker, Vision, dashboard widgets | None | Dropped. None affect the site. |

## 3. How the photos move

**Where the originals go.** Into an R2 bucket (suggested name `callum-media`) through EmDash's media library, untouched, with their original file names. Only the 240 used in posts move. The other 10 stay in the export archive (open question 8).

**How they are resized and served.** As on manhole.gallery: pages use `<Image>` from `emdash/ui`, which hands the work to Astro's image tools. During the build Astro fetches each original from the site's media address, makes the sizes, and writes them into `/_astro` as static files. Visitors never touch R2 or the Worker for a photo.

What that means here:

- Today no photo is processed at build. Afterwards all of them are. The pages ask for these widths today: 320, 480, 640, 800, 960, 1280, 1600, 1984, 2000 and 2400, plus cropped thumbnails and a 1600 × 900 share image per article and per photo. Copied as they are, that is several thousand files from 635 MB of originals.
- So the port uses one short list of widths for the whole site (suggested: 480, 800, 1280, 1920, set once in `image.breakpoints` as manhole does) and WebP only, which is what the site serves today. AVIF can be added later; it is much slower to make.
- Astro keeps finished sizes between builds on the same machine **(inferred)**, so the first build is the slow one.
- A build fails if a photo cannot be fetched. Manhole's `MEDIA_ORIGIN` setting exists for exactly this and is copied over.

The other way is to resize on request with Cloudflare Images (`/cdn-cgi/image/...`), which cherwell-dmo does. It keeps builds quick but is charged per size made each month, and it puts a request-time service back in front of the photos. I recommend build-time resizing and keeping this as the fallback if builds prove too slow.

**What replaces the placeholder colour.** `photos.placeholder_colour` (Sanity's colour, carried over) feeds the same `--photo-bg` style that `HeroMedia.astro` and the photo pages use now. For photos added later, EmDash's own `dominantColor`.

One catch found in the code: EmDash skips making a placeholder for any photo over about 8 megapixels unless the upload includes a small thumbnail. Many of these photos are 12 megapixels. The admin sends a thumbnail by itself; the import script must send one too.

**What replaces the hotspot.** The focal point on the library item (`focalX`, `focalY`, 0 to 1, the same scale as Sanity's `hotspot.x` and `hotspot.y`). EmDash turns it into the CSS `object-position` that `StoryCard.astro` and `index.astro` work out by hand today.

**Photo addresses.** `/photos/<id>` keeps working with no redirect, because the `photos` entry's slug is the same 12 characters. `/photos/in/<post slug>` and `/article/<slug>` are built from post slugs, which are copied unchanged. The check in section 5 compares the full list of addresses before and after.

## 4. Hosting and build changes

**Static or server-rendered?** It stays static (`output: 'static'`). EmDash's own routes (the admin, its API, the media files) run in the Worker; EmDash marks them as not prerendered itself. This is how manhole.gallery runs. EmDash's starter notes say content pages must be server-rendered; manhole shows that prerendering works, and it suits a site that changes a few times a year.

**`astro.config.mjs`**

- Add the `@astrojs/cloudflare` adapter, with `remoteBindings` on for production builds so a build reads the live database.
- Add `@astrojs/react` (the admin needs it) and `emdash()` from `emdash/astro`, with `d1({ binding: 'DB', session: 'auto', coalesce: true })` and `r2({ binding: 'MEDIA' })` from `@emdash-cms/cloudflare`.
- Copy manhole's build modes (production, local, bootstrap) and its `MEDIA_ORIGIN` / `siteUrl` handling.
- Set `image.breakpoints` and `image.layout`. Remove `image.remotePatterns` for `cdn.sanity.io`.
- Remove `setDefaultAutoSelectFamily(false)`; it exists only to work around dropped connections to Sanity.
- `prefetch` and `build.inlineStylesheets` stay. `@astrojs/sitemap` stays, but EmDash adds its own `/sitemap.xml`, so check the two do not disagree (manhole writes its own `sitemap-pages.xml` instead).

**`wrangler.jsonc`** (today it only serves `./dist`)

- `main: "./src/worker.ts"` and `compatibility_flags: ["nodejs_compat"]`.
- `d1_databases` (binding `DB`, `remote: true`), `r2_buckets` (binding `MEDIA`), `kv_namespaces` (binding `SESSION`), `images` (binding `IMAGES`), `durable_objects` (`EMDASH_ROOMS` → `EmDashRoom`), a one-minute cron, and the `routes` for the domain.
- The `assets` block goes; the adapter writes it.

**New files:** `src/worker.ts` (re-exports `EmDashWorker` from `@emdash-cms/cloudflare/worker`), `src/live.config.ts` (the `emdashLoader()` boilerplate), `seed/seed.json` (site title only), `emdash-env.d.ts` (generated types), and `src/lib/content.ts` for the queries.

**Cloudflare resources to create**

| Resource | Suggested name | How |
| --- | --- | --- |
| D1 database | `callum` | Made by the first deploy |
| R2 bucket | `callum-media` | `npx wrangler r2 bucket create callum-media` |
| KV namespace (admin sign-in sessions) | made by the first deploy | |
| Durable Object (two people editing at once) | made by the deploy | |
| A new Worker | `callum-emdash` | A new name, so the current `callum` Worker stays as it is for rollback |
| A preview address | `preview.callum.co.uk` | Used until cutover |

The Worker will need the Workers Paid plan: manhole's README records that the EmDash Worker is over the free plan's size limit.

**Effect on build time.** A build now reads the database over the network and makes photo sizes. Expect the first build to take much longer than today and later ones to be close to today's, because finished sizes are reused **(inferred)**. A build also needs a signed-in `wrangler` on the machine. If the site is built by Cloudflare from Git today, that set-up has to change (open question 2).

**Effect on prefetch and page transitions.** None expected. `BaseLayout.astro` uses the browser's own cross-page transitions (`@view-transition` in CSS) with no client router, and prefetch on hover works on plain links. Pages stay plain static files. Photos move from `cdn.sanity.io` to the site's own domain, which removes one outside connection per page.

**Day-to-day change.** Local development needs no Sanity login and no second server: `npm run dev` runs the site and the admin together on a local database. The `dev` script loses `concurrently` and the Studio.

## 5. The migration, step by step

Scripted steps are marked **S**. Steps that need you are marked **P**.

**Export**

1. **P** Stop editing in Sanity from this point.
2. **S** `npx sanity dataset export staging migration/sanity-staging.tar.gz`. This reads every document and every original file (about 650 MB). It does not change Sanity. Needs a signed-in Sanity CLI. The file is not committed. It is also the rollback archive.
3. **S** Record a list of every address on the live site (from its sitemap) for the check in step 14.

**Transform**

4. **S** `scripts/migrate/transform.mjs` reads the export and the approved rows of `photo-details-draft.csv`, and writes one file describing everything to load: countries, photos (with alt, title, place, date, camera line, GPS, colour, focal point) and posts with their blocks. It uses no network and can be run again and again. It also writes a report: every count in the table in section 2, plus anything it could not map.
5. **P** Read the report. It should show nothing unmapped.

**Import, on this machine first**

6. **S** Start the local site with a working seed that defines the three collections, the four block types and the relation.
7. **S** `scripts/migrate/load.mjs` uses `EmDashClient` from `emdash/client` against the local site:
   - uploads each of the 240 originals with its alt text, its size and a small thumbnail (for the placeholder);
   - sets the focal point on the 6 photos that have one;
   - creates the countries, then the `photos` entries with slug = today's short id, then the posts with their blocks, country links and original publish dates.
   It keeps a note of what it has made so a second run adds nothing twice.
8. **S** Build the site from the local database.

**Verify (locally)**

9. **S** Counts from EmDash against the report from step 4: 16 posts, 19 countries, 240 photos, 254 photo uses, 186 blocks (81 / 65 / 25 / 15), 119 captions, the number of post-to-country links, 32 photos with camera details, 9 with GPS, 6 focal points. Alt text: 34 if no sheet rows are approved, more if they are.
10. **S** Each uploaded file's fingerprint (SHA-256) against the original in the export.
11. **S** Compare the text of every built page with the same page on the live site. Differences should only be photo addresses.
12. **P** Spot checks, by eye, old and new side by side:
    - `/article/trans-siberian` (the longest, 43 blocks) and `/article/vientiane-laos` (the shortest, 2);
    - `/article/100-countries` (newest; its lead photo has GPS) and `/article/pages-from-damascus`;
    - `/article/north-korea-1` to `-4` (a series: check the order and "next story");
    - a post with headings and links: table of contents and every link;
    - the homepage cards for the 4 photos with an off-centre focal point;
    - `/photos/9ad125fc4e67` (place from GPS, camera line, map link) and `/photos/821148a44426`;
    - one photo used in two places: one photo page, linked from both;
    - the one PNG;
    - `/photos` and one `/photos/in/<slug>` page;
    - a share preview for an article and a photo (the 1600 × 900 image);
    - the loading tint and fade on a slow connection;
    - `/font` and the 404 page (no CMS content; should be untouched).

**Import, production**

13. **S** `npx emdash site export --url http://localhost:4322 --output migration/callum.emdash` packs the checked local site (content model, entries, dates, photos) into one file. Not committed.
14. **P + S** Follow manhole's "Rebuilding from nothing" steps: create the bucket, first deploy with an empty database to `preview.callum.co.uk`, create your admin passkey, then
    `npx emdash site import migration/callum.emdash --url https://preview.callum.co.uk --analyze`, read the plan it prints, and run it again with `--plan <digest> --confirm`. Deploy with `MEDIA_ORIGIN` set to the preview. Repeat checks 9, 11 and 12 on the preview, and compare its address list with step 3.
15. **P** Cutover: move the `callum.co.uk` domain to the new Worker and deploy once more without `MEDIA_ORIGIN`. This is the only step visitors can notice, and it is undone by moving the domain back.

The seed file that ships in the repo must define no collections, because a site package can only be imported into a site with no relations (manhole's README says so). The working seed from step 6 lives in `migration/` and is used locally only.

## 6. The drafted photo details (`photo-details-draft.csv`)

The sheet has 240 rows, one per photo, with a drafted place on 238 and a drafted alt text on all 240. No row is approved yet.

**Apply the approved rows during the import. Do not write them to Sanity first.** Reasons:

- Writing to Sanity means changing 240 files and 254 uses in a system about to be retired, then exporting them again. That is two chances for a mistake instead of one.
- The sheet already carries the Sanity file id for each row (`Sanity asset` column), which is exactly the key the transform step needs.
- The two places the details would land in Sanity (alt on the file, place on each use) are not where they end up in EmDash anyway.

How rows are applied:

| Sheet column | Approved row (`y`) | Row not approved |
| --- | --- | --- |
| `Draft alt text` | becomes the photo's alt text | keeps today's alt (34 photos have one); otherwise the caption, as the site does now |
| `Draft place` | becomes `photos.place` | left empty |
| `Your caption` | if you changed it, replaces the caption (open question 10) | caption unchanged |

The sheet has no date column, so `taken_on` comes only from camera data (32 photos).

Approval does not have to be finished before the import. The load script can be run again later for details only, or you can type them into the admin. It is tidier to approve first.

The `place` and `takenOn` fields added to the Sanity schema in the uncommitted work (`src/sanity/schemas/objects/photoFields.ts`) can stay as they are. They are empty, harmless, and disappear with the rest of `src/sanity/`.

## 7. Sanity afterwards, and the way back

**For 30 days after cutover:** leave the Sanity project, its files and `callum.sanity.studio` exactly as they are, and do not edit there.

**Then remove from the repo:**

- `sanity.config.tsx`, `sanity.cli.ts`, everything under `src/sanity/`, `src/components/SanityImage.astro`.
- Packages: `@sanity/client`, `@sanity/image-url`, `astro-sanity-picture`, `groq`, `sanity`, `@sanity/vision`, `@sanity/dashboard`, `sanity-plugin-media`, `sanity-plugin-asset-source-unsplash`, `sanity-plugin-dashboard-widget-document-list`, `styled-components`, `country-code-emoji`, `concurrently`, and the `@sanity/uuid` override. `@phosphor-icons/react` too if nothing outside the Studio uses it (check first). `react` and `react-dom` stay, as the admin needs them.
- Scripts `studio:dev`, `studio:build`, `studio:deploy`; the Sanity parts of `README.md`.

**Then, when you choose:** take the hosted Studio down and delete the Sanity project. Keep `migration/sanity-staging.tar.gz` somewhere safe for good; it is the only full copy of the old structure.

**Rollback.**

- *Before cutover* there is nothing to roll back. All work is on a branch, a new Worker and a preview address. The live site and Sanity are untouched.
- *After cutover*, the old `callum` Worker still exists with the last Sanity-built pages on it. Moving the domain back to it restores the old site in minutes. Tag the last Sanity-based commit so it can also be rebuilt.
- This works for as long as the Sanity project and its files exist, which is why they are kept for 30 days.
- Anything written in EmDash after cutover is not in Sanity. If you roll back after editing, that writing has to be copied across by hand.

## 8. Order of work against the redesign and the catalogue

**Land both first.** My recommendation:

1. Merge the redesign PR (wrux/callum#373). It is open and mergeable.
2. Commit the uncommitted homepage and photo catalogue work as its own PR and merge it.
3. Start the migration on a new branch from `main`.

Why:

- The migration rewrites the same files the uncommitted work changes (`HeroMedia.astro`, `StoryCard.astro`, the three block components, `index.astro`, `article/[slug].astro`, `BaseLayout.astro`). Doing both at once guarantees conflicts and makes "did the migration change anything?" impossible to answer.
- The catalogue defines what has to be preserved: the `/photos/<id>` addresses, the photo details, the fallback rules in `src/sanity/queries/photos.ts`. It should be settled and live before it is ported.
- The page-by-page comparison in section 5 needs a fixed "before".

The catalogue PR should not wait for the sheet to be approved, and nothing from the sheet should be written to Sanity (section 6).

## 9. Open questions

Each can be answered in a sentence. My recommended answer follows each.

1. **Is callum.co.uk on the same Cloudflare account as manhole.gallery (wrux, with Workers Paid and R2 switched on)?** Recommended: yes, use that account; otherwise the paid plan and R2 need turning on first.
2. **Is the site deployed from this machine today, or built by Cloudflare from Git?** Recommended: deploy from this machine, as manhole does, because a build needs to read the live database.
3. **Are the `/photos` pages live yet?** Recommended: keep the same ids either way; it costs nothing.
4. **Should each photo get its own entry in a `photos` collection, or should place and date sit on each use as they do in Sanity?** Recommended: its own entry. A photo used twice then has one set of details, and camera data has somewhere to live.
5. **Are you happy for the admin login to be at `callum.co.uk/_emdash/admin`, protected by your passkey?** Recommended: yes, the same as manhole.gallery.
6. **Should photo sizes be made at build, or on request by Cloudflare Images?** Recommended: at build, with a short list of sizes.
7. **WebP only, or AVIF as well?** Recommended: WebP only to begin with, which matches today.
8. **Should the 10 unused image files, the 5 unused countries, the 1 `author` and the 2 `photograph` documents move?** Recommended: move all 19 countries; leave the rest in the export archive.
9. **Will you approve the sheet before the import?** Recommended: yes if you can; unapproved rows keep today's text and can be loaded later.
10. **If you edited `Your caption` on an approved row, should it replace the caption on the site?** Recommended: yes.
11. **How long should Sanity be kept after cutover?** Recommended: 30 days, with the export file kept for good.
12. **Is `staging` the only Sanity dataset with content in it?** Recommended: assume yes and confirm with `npx sanity dataset list` at export time.
13. **Which EmDash version: 1.7 as on manhole, or the newest (1.8)?** Recommended: the newest; update manhole separately.

### Decisions, 31 December 2026

Callum answered questions 1 to 8. Where an answer differs from the recommendation above, the answer wins and the rest of this plan should be read with it in mind.

1. **Account:** the same Cloudflare account as manhole.gallery.
2. **Deploys:** built and deployed by Cloudflare from Git, not from this machine. This differs from the recommendation. The Cloudflare build therefore has to read the live database and fetch the originals itself, so it needs an API token in its build settings, and it cannot rely on resized photos being kept between builds unless Cloudflare's build cache holds them. Both are to be proven before cutover. Sections 1, 4 and 5 still describe `npm run deploy` from this machine; that is now the fallback only.
3. **Photo pages:** they go live now, with the redesign, on Sanity.
4. **Photos:** each photo gets its own entry, with a readable slug made from its title, so the address reads `/photos/<readable-slug>`. This differs from section 2 and 3, which kept the 12-character id as the slug. Because the pages go live first with the short ids, each old `/photos/<id>` address needs a redirect to the new one. The short id is kept on the entry for that.
5. **Admin:** `callum.co.uk/_emdash/admin` behind a passkey.
6. **Photo sizes:** made at build. The whole site stays static.
7. **Formats:** WebP only for now.
8. **Leftovers:** everything moves (all 19 countries, the 10 unused image files, the `author` and the 2 `photograph` documents) and is tidied up afterwards.

Questions 9 to 13 are not answered yet; the recommended answers are used until they are.

### What the first rehearsal showed, 31 December 2026

A full rehearsal ran on this machine on the `emdash-migration` branch: export, reshape, load into a local EmDash 1.8 site, check, and a complete static build with every page reading from EmDash. How to run it is in `migration/README.md`.

**Worked**

- Every count matched the report: 16 stories, 19 countries, 240 photo entries, 254 uses, 186 blocks (81 / 65 / 25 / 15), 119 captions, 34 alt texts, 9 with GPS, 6 focal points, 13 leftovers, 250 files stored byte for byte as uploaded, all 250 with a loading placeholder.
- The build made 516 pages (the extra ones are the old short photo addresses, each sending the visitor on to the new one).
- Astro does keep resized photos between builds on the same machine: about 2 minutes cold, 20 seconds warm.
- Slugs that start with a digit are accepted. Sanity's links inside text render unchanged. No photo has two different focal points.

**Different from the plan**

- **Sanity will not hand an untouched original to a signed-out request.** It serves a recompressed copy with the camera data removed (half the size). The rehearsal used those copies. The real import needs `npx sanity login` first; the load step refuses the copies unless told to accept them.
- **Photo sizes.** Copying today's widths made 3,107 files and 720 MB. Every photo is now made in the same three widths (480, 960, 1920) wherever it appears, plus one 1200 × 630 picture for link previews: about 1,300 files and 270 MB from the recompressed copies. Expect more from the originals.
- **Camera details: 15 photos, not 32.** 32 files carry camera data, but only 15 have the fields the photo page shows. This matches the live site.
- **The pages could not be moved one at a time.** Under the Cloudflare adapter the old Sanity pages fail in development, so the whole site was switched in one go. `src/sanity/` and the Studio are still in the repo but no page uses them.
- **Entries are created as drafts and then published**; the publish step is what takes the original date.
- **Untitled photos** (51 of them) get an address from their story and a number, such as `/photos/chernobyl-3`. A caption or an approved sheet row gives a better one.
- `@astrojs/cloudflare` is pinned to version 14, as on manhole. Version 15 wants a different config file.

**Second run, with the originals (31 December 2026)**

Signed in with the account that owns the project, the export fetched all 250 untouched originals (682 MB on disk), each matching Sanity's checksum. A fresh local site was loaded from them and every check passed, including "250 files that are untouched Sanity originals". The build made 516 pages and 1,310 files in `_astro` (233 MB) in one minute from cold; no file is over 20 MB. So the size worry is settled: the originals cost no more than the copies did, because every photo is resized to the same three widths either way.

Only the `staging` dataset matters. `production` is an old copy (14 stories, 188 images, last edited February 2022) and is not moved.

**Still to prove**

- The Cloudflare build from Git reading the live database and fetching originals (decision 2), and whether its build cache keeps the resized photos.
- A site import keeping the photo ids consistent between stories and photo entries.

## 10. Rough sizes

| Phase | Size | Who |
| --- | --- | --- |
| 0. Merge the redesign, commit and merge the catalogue | Small | You, with review |
| 1. Put EmDash into the repo: packages, config, Worker entry, content model, running locally | Medium | Scripted / developer |
| 2. Export, transform and load scripts, and a full dry run on this machine | Medium | Scripted / developer |
| 3. Port every page and component from Sanity data and images to EmDash | Large | Developer |
| 4. Verify: counts, page comparison, spot checks | Small to medium | Scripted, then you |
| 5. Production: resources, first deploy, import, preview, cutover | Medium | You and developer together |
| 6. Remove Sanity from the repo and retire the project | Small | Developer, then you |
| Approving the 240 rows of the sheet | Medium | You, any time before or after |

Phases 1 and 2 can overlap. Phase 3 depends on 1. Nothing public changes until the last step of phase 5.

## 11. What was checked, and what is assumed

**Confirmed by reading code, configuration or data**

- *manhole* (`astro.config.mjs`, `wrangler.jsonc`, `src/worker.ts`, `src/live.config.ts`, `src/lib/content.ts`, `src/lib/media.ts`, `src/pages/post/[slug].astro`, `src/components/CoverCard.astro`, `seed/seed.json`, `README.md`, `emdash-env.d.ts`, and the inside of `migration/manhole.emdash`): static output with the Cloudflare adapter; D1, R2, KV, Images and Durable Object bindings; production builds read the live database; `<Image>` from `emdash/ui`; the reference-field relation between posts and locations; the bootstrap, import and `MEDIA_ORIGIN` steps; the paid-plan note; the package keeps slugs, original dates, alt text and the media files.
- *cherwell-dmo* (`site/astro.config.mjs`, `site/wrangler.jsonc`, `tools/meridian-import.mjs`, `tools/post-seed.mjs`, `site/src/lib/view/images.ts`): server-rendered; content loaded through a generated seed with `$media` addresses plus a follow-up script for what a seed cannot hold (publish dates, SEO); photos resized on request with Cloudflare Images. Its lockfile pins EmDash 1.6.0.
- *EmDash package source and bundled docs, version 1.8.0*: field types including `image`, `repeater`, `portableText`, `blocks` and `reference`; `blockTypes` and what a block may contain (no references inside blocks); `<Blocks>`, `<PortableText>` and `<Image>`; the image value's shape (alt, caption, size, blurhash, dominant colour, focal point); the media record's columns (no custom fields); no reading of camera or GPS data; focal point turned into `object-position`; placeholders skipped for large photos unless a thumbnail is sent; 50 MB upload limit; `EmDashClient` with `create` (accepts `publishedAt` and `createdAt`), `mediaUpload`, `createCollection`, `createField`, `createBlockType`; `emdash site export` / `site import --analyze` / `--plan --confirm`; EmDash marks its own routes as not prerendered.
- *This repo*: every file under `src/sanity/`, the config files, and every use of Sanity images in `src/components/`, `src/pages/` and `src/layouts/`.
- *Sanity content*: the counts in section 2, from two read-only queries against the public `staging` dataset.
- *The sheet*: 240 rows, none approved.

**A caveat on the EmDash source.** Neither sibling project has its packages installed on this machine, so I read EmDash 1.8.0 from another project here (`/Users/callum/Development/TEST/HUTTO`). Manhole's lockfile pins 1.7.0. The features this plan relies on are used by manhole (1.7.0) or by cherwell's seed (1.6.0), except where listed below.

**Inferred, to prove in the dry run**

- Astro reuses resized photos between builds on the same machine.
- The exact tool that resizes photos at build (the Cloudflare Images binding or a local one). Manhole's README confirms the result, not the mechanism.
- A site import keeps a photo's library id consistent between posts and `photos` entries. The join only needs them to match each other, not to stay the same as on this machine.
- Editing alt text in the library does or does not update places the photo is already used (section 2).
- Sanity's link format inside text is accepted unchanged by EmDash's `<PortableText>`.
- Entry slugs may be 12 hex characters that start with a digit.
- The static-file limits of a Worker comfortably cover a few thousand photo files.
- No photo is used twice with two different focal points.

**Not done, by design.** Nothing was installed, built, exported, imported or deployed. Nothing was written to Sanity or Cloudflare. The only file created is this one.
