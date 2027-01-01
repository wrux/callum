# Website for callum.co.uk

Quick and simple website for [callum.co.uk](https://callum.co.uk), built with [AstroJS](https://astro.build) and [EmDash](https://emdashcms.com), and hosted on Cloudflare.

Every page is a static file built from the content in EmDash. The EmDash admin lives at `/_emdash/admin`. A push to `main` builds and deploys the site. See [`migration/README.md`](migration/README.md) for how the content was moved from Sanity.

Feel free to fork this project or take code as you please, with two exceptions.

## What isn't included

The code is yours to reuse. These are not:

- **The Bonnyman Display font**: the files in `public/fonts/` and the script that builds them in `scripts/font/`. The font is free to use but may not be modified or redistributed. See the [font licence](public/fonts/bonnyman-display-licence.txt), and get your own copy from [callum.co.uk/font](https://callum.co.uk/font).
- **The logo and wordmark**: `public/logo-symbol.svg`, `public/wordmark-symbol.svg` and the favicons. These are my personal branding.

If you fork the site, please remove them and use your own.

## Rebuilding the font

The font is generated from the hand-drawn wordmark. To rebuild it after changing `scripts/font/build_font.py`:

```bash
python3 -m venv .venv-font
.venv-font/bin/pip install fonttools brotli shapely numpy
.venv-font/bin/python scripts/font/build_font.py
```

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                | Action                                                |
| :--------------------- | :---------------------------------------------------- |
| `npm install`          | Installs dependencies (Node 22.16 or newer)           |
| `npm run dev`          | Starts the site and EmDash at `localhost:4322`        |
| `npm run build`        | Builds the production site to `./dist/`               |
| `npm run build:local`  | Builds from the local database instead of production  |
| `npm run preview`      | Previews the build locally                            |
| `npm run deploy`       | Builds and deploys by hand                            |
| `npm run astro ...`    | Runs Astro CLI commands                               |
