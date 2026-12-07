# Laplace Docs

The documentation site for Laplace, built with [Astro](https://astro.build) and [Starlight](https://starlight.astro.build). It is static HTML, styled as a mecha blueprint console with JetBrains Mono.

## Develop

Requires Node `22.19.0` (see `.node-version`) and pnpm `10.34.9`.

```sh
cd docs-site
pnpm install --frozen-lockfile
pnpm dev
```

## Build

```sh
pnpm build      # writes static output to dist/ and runs Pagefind search indexing
pnpm preview    # serves dist/ locally
```

## Layout

| Path                     | Purpose                                                               |
| ------------------------ | --------------------------------------------------------------------- |
| `astro.config.mjs`       | Site URL, sidebar order, theme and font wiring                        |
| `src/content/docs/`      | Pages, one Markdown file per topic                                    |
| `src/styles/laplace.css` | Obsidian (dark) and Daylight (light) theme tokens and console styling |
| `src/assets/brand/`      | Wordmark used in the header                                           |
| `public/`                | Favicon and Cloudflare `_headers`                                     |

Colors mirror `src/styles/tokens.css` in the desktop app. Keep them in sync when the app palette changes.

## Deploy to Cloudflare Pages

Connect the repository in the Cloudflare dashboard (Workers & Pages → Create → Pages → Connect to Git) with these settings:

| Setting                | Value                                          |
| ---------------------- | ---------------------------------------------- |
| Root directory         | `docs-site`                                    |
| Build command          | `pnpm install --frozen-lockfile && pnpm build` |
| Build output directory | `dist`                                         |
| Environment variable   | `NODE_VERSION` = `22.19.0`                     |
| Environment variable   | `DOCS_SITE_URL` = `https://your-domain`        |

Then attach your domain under the project's **Custom domains** tab. `DOCS_SITE_URL` must match that domain so canonical links and the sitemap are correct.

## Content rules

- Each page starts with a `hud-kicker` line (`DOC-xx.x // SECTION`) under the title.
- Describe behavior the way the app does today. If a feature is partly built, say so.
- Keyboard chords use `<kbd>`, for example `<kbd>Mod</kbd> + <kbd>P</kbd>`. `Mod` means ⌘ on macOS.
