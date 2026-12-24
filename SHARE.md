# Anime share pages

Shared anime links look like:

```
https://anilove.us.ci/anime/<AniList anime id>
```

The page is rendered server-side by a Cloudflare Worker (`worker.js`) so social apps
(WhatsApp, Telegram, Discord, X, Facebook) get the anime title, synopsis and artwork from real
Open Graph / Twitter meta tags. The landing page has no Worker route: `docs/index.html` is
served as a static asset.

AniList serves a server-rendered page with Open Graph tags and JSON-LD to non-browser user
agents at `https://anilist.co/anime/<id>`. The metadata includes `og:title`,
`og:description`, `og:image` (`https://img.anili.st/media/<id>`), poster, banner and
JSON-LD fields. AniList returns `404` for unknown and adult titles on that page, so they stay
hidden.

AniList blocks Cloudflare Workers' egress range, so the Worker normally calls
`https://updates-mu-inky.vercel.app/api/anime?id=<id>` (the serverless endpoint in the
`AniLove-updates` repo). That endpoint fetches the AniList anime page, parses its metacard,
and returns the public metadata with caching — no GraphQL is used. If the endpoint is
unreachable, the Worker tries the AniList page directly. The Worker can be pointed at a
different endpoint with the `MEDIA_API_URL` variable in `wrangler.jsonc`. Responses include
`x-anilove-source: anilist-metacard | anilist-page` to show which path was used.

## Hosting

Cloudflare Workers Builds connects to this repository with:

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Build command | *(leave empty)* |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

`wrangler.jsonc` configures the Worker:

- Worker name: `anilove-android`
- Static assets: `docs/`
- Worker script: `worker.js`
- `assets.run_worker_first`: `["/anime/*"]`

Every other path is served directly as a static file from `docs/`. `docs/_headers` gives
`/.well-known/assetlinks.json` the right content type and security headers; `_headers` rules
do not apply to Worker-generated `/anime/*` responses, which set their own headers.

Production uses the custom domain `https://anilove.us.ci/` attached to the Worker. GitHub
Pages still mirrors the static `docs/` files at
`https://anilove-franchise.github.io/AniLove-Android/`, but per-anime share pages need the
Worker domain because GitHub Pages cannot run the Worker.

## Changing the share host

The host is intentionally kept in one place per side:

- **App share URL:** `VITE_SHARE_BASE_URL` at web build time (default
  `https://anilove.us.ci`), read by `src/services/share.ts` in the app repo.
- **Android App Links:** the `ANILOVE_SHARE_HOST` Gradle property (default
  `anilove.us.ci`), substituted into `android/app/src/main/AndroidManifest.xml`.
- **Digital Asset Links:** `docs/.well-known/assetlinks.json` is served from the same host
  and contains `com.anilove.app` plus the release signing certificate SHA-256.
- **Canonical / social meta / sitemap:** `docs/index.html`, `docs/privacy.html`,
  `docs/robots.txt`, `docs/sitemap.xml`.

When changing the domain, update all of these and rebuild the APK. Android verifies App
Links at install time from `https://<host>/.well-known/assetlinks.json`.

## Behavior

- Unknown IDs and adult titles (`isAdult: true` on AniList) return the same `404` page with
  `noindex, nofollow`; adult titles are never exposed by the share site.
- The app avoids the share-site URL for adult titles and falls back to the plain AniList link.
- The page has an **Open in AniLove** button (`anilove://anime/<id>` with an Android intent
  fallback) and a **Download APK** button that always points at
  `https://github.com/AniLove-franchise/AniLove-Android/releases/latest/download/AniLove.apk`.
- Signed-in app users get an in-app share sheet (copy link, external share, DM); signed-out
  users go straight to the system share sheet. DM shares send only
  `https://anilist.co/anime/<id>` so AniList renders its own anime card.
