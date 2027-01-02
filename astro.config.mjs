import { setDefaultAutoSelectFamily } from 'node:net';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { d1, r2 } from '@emdash-cms/cloudflare';
import emdash from 'emdash/astro';

// Node's happy-eyeballs IPv6/IPv4 race (autoSelectFamily, on by default since
// Node 20) intermittently kills outgoing connections with ECONNRESET on some
// networks, failing builds or stalling them for 20s+ in retry backoff.
setDefaultAutoSelectFamily(false);

const SITE = 'https://callum.co.uk';

/*
 * Every page is a static file. EmDash's admin, API and media routes run on
 * demand in the Worker.
 *
 * What a build reads its content from (CALLUM_BUILD):
 * - unset (`npm run build`, and Cloudflare's build from Git): the production
 *   D1 database through a remote binding, with photos fetched from the live
 *   site to resize them.
 * - `local` (`npm run build:local`): the local D1 in .wrangler/state, with
 *   photos from the dev server (`npm run dev` must be running).
 * - `bootstrap` (`npm run deploy:bootstrap`): an empty database, for the first
 *   deploy, before production has any content.
 */
const building = process.argv.includes('build');
const target = building ? (process.env.CALLUM_BUILD ?? 'production') : 'dev';
// Where EmDash says its media lives; prerendered pages fetch photos from it to
// resize them, and a 404 fails the build. MEDIA_ORIGIN overrides it for a build
// while the domain points elsewhere (e.g. https://preview.callum.co.uk). It is
// also EmDash's siteUrl, which sets the passkey domain, so rebuild without it after.
const mediaOrigin =
  (building && process.env.MEDIA_ORIGIN) ||
  { production: SITE, bootstrap: SITE, local: 'http://localhost:4322' }[target];

// https://astro.build/config
export default defineConfig({
  site: SITE,
  output: 'static',
  adapter: cloudflare({
    // Only a production build reads the production database (`remote` in wrangler.jsonc).
    remoteBindings: target === 'production',
    ...(target === 'bootstrap' && {
      persistState: { path: '.wrangler/bootstrap' },
    }),
  }),
  redirects: Object.fromEntries(
    [
      // The four North Korea parts became one story on 1 January 2027.
      ...[1, 2, 3, 4].map((part) => [`north-korea-${part}`, 'north-korea']),
      // Stories given an address that names the place, 2 January 2027.
      ['photos-from-malta', 'malta-valletta-mdina'],
      ['myanmar-street-photography', 'yangon-street-photography'],
      ['visiting-a-tibetan-monastery', 'rongwo-monastery-tongren'],
      [
        'jiuquan-great-wall-zhangye-landform',
        'great-wall-jiayuguan-zhangye-danxia',
      ],
    ].map(([from, to]) => [
      `/article/${from}`,
      { status: 301, destination: `/article/${to}` },
    ]),
  ),
  prefetch: {
    // Without the ClientRouter, prefetchAll defaults to false — keep every
    // internal link prefetching on hover.
    prefetchAll: true,
    defaultStrategy: 'hover',
  },
  build: {
    concurrency: 2,
    inlineStylesheets: 'always',
  },
  vite: {
    // For code that builds a media address itself (the link-preview pictures).
    define: { __MEDIA_ORIGIN__: JSON.stringify(mediaOrigin ?? '') },
    build: {
      target: 'es2022',
      cssTarget: 'chrome120',
    },
  },
  image: {
    // Photos are resized at build, WebP only. Every photo is made in these
    // three widths and no others (see src/components/Photo.astro), which keeps
    // a build to about 750 files.
    breakpoints: [480, 960, 1920],
  },
  integrations: [
    react(),
    emdash({
      // Bindings are declared in wrangler.jsonc.
      database: d1({ binding: 'DB', session: 'auto', coalesce: true }),
      storage: r2({ binding: 'MEDIA' }),
      // Dev leaves it unset so media URLs follow the request.
      ...(mediaOrigin && { siteUrl: mediaOrigin }),
    }),
    // The old short photo addresses only redirect, so they stay out of the sitemap.
    sitemap({ filter: (page) => !/\/photos\/[0-9a-f]{12}\/?$/.test(page) }),
  ],
  server: { port: 4322 },
  devToolbar: { enabled: false },
});
