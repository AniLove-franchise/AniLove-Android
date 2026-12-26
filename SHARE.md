# Anime share pages

Shared anime links look like:

```
https://anilove.us.ci/anime/<AniList anime id>
```

The page is rendered server-side by a Cloudflare Worker (`worker.js`) so social apps
(WhatsApp, Telegram, Discord, X, Facebook) get the anime title, synopsis and artwork from real
Open Graph / Twitter meta tags. The landing page has no Worker route: `docs/index.html` is
served as a static asset.

The Worker gets metadata directly from the public AniMap API:

```text
https://animap.id/api/anilist/<id>/raw
```

That returns the stored AniList metadata (title, description, cover, banner, format, status,
episodes, year, score, genres, studios) without GraphQL and without a Vercel relay. The
Worker sets the social card image to `https://img.anili.st/media/<id>`, so the share preview
uses AniList's own generated card.

If animap.id is unreachable, the Worker tries the AniList anime page directly. Responses
include `x-anilove-source: animap | anilist-page` to show which path was used.

The `/anime/<id>` page uses a card-style hero adapted from the AniList social card:
blurred artwork background, season/format/episode line, big title, accent-coloured studio and
score, genre pills, and the cover art in a slanted panel on the right (stacked on mobile).

Adult / 18+ titles are blocked on the share Worker and return the `404` `noindex` page.
Detection is layered because AniMap's raw payload does not include AniList's `isAdult` flag:
it blocks when `isAdult` is true, when metadata mentions `18+` / `R-18` / `NSFW` / explicit
adult wording, or when genres/tags include `Hentai`, `Ecchi`, `Nudity`, or similar adult tags
(`Primarily Adult Cast` is ignored). The app still sends adult titles to their AniList URL
instead of generating a site share link.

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
- `assets.run_worker_first`: `["/anime/*", "/download/*"]`

Every other path is served directly as a static file from `docs/`. `docs/_headers` gives
`/.well-known/assetlinks.json` the right content type and security headers; `_headers` rules
do not apply to Worker-generated `/anime/*` and `/download/*` responses, which set their own
headers.

### Browser caching

Only the Worker routes (`/anime/*`, `/download/*`) invoke the Worker; static pages and assets
are served by Workers Static Assets. A successful `/anime/<id>` page is cached in the browser
for 6 hours, so repeat views skip the Worker invocation completely:

```text
Cache-Control: public, max-age=21600, s-maxage=21600, stale-while-revalidate=86400
```

The edge copy is also stored in Cloudflare's Cache API for 6 hours (keyed by
`RENDER_CACHE_VERSION`) so cache misses only call AniMap once per TTL. Invalid/blocked titles
(404) and temporary failures (503) remain `no-store`, and static site assets keep their own
headers. Bump `RENDER_CACHE_VERSION` whenever the rendered page or its cached response headers
change.

The APK proxy at `/download/AniLove.apk` keeps a shorter cache
(`max-age=300, s-maxage=600, stale-while-revalidate=60`) because its URL stays the same across
releases and must pick up a new APK quickly.

The **Download APK** buttons use the same-origin Worker route `/download/AniLove.apk`. The
Worker fetches the APK from the Dropbox mirror (`www.dropbox.com` shared link with `dl=1`,
falling back to the latest GitHub release asset) and streams it with
`Content-Type: application/binary`, `Content-Disposition: attachment; filename="AniLove.apk"`,
and `nosniff`. This matters on Android Chrome:

- Linking directly to `www.dropbox.com/...&dl=1` downloads without the “File might be harmful”
  warning, but the Dropbox Android app intercepts the link and opens instead of the browser.
- Linking directly to `dl.dropboxusercontent.com/...&dl=1` stays in the browser but serves
  `application/vnd.android.package-archive`, which triggers Chrome's warning.
- Proxying same-origin with `application/binary` avoids both: Chrome never sees a Dropbox URL
  and downloads the APK cleanly without the Dropbox app opening.

The Dropbox copy is uploaded by `AniLove-updates/publish-dropbox.mjs` on each public release
(the scoped Dropbox app only sees its own app folder; credentials live in the git-ignored
`AniLove-updates/.keys/dropbox.env`). The GitHub release asset and signed update feed are
unchanged and remain the source for the in-app updater.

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

- Unknown IDs and blocked adult/18+ titles return the `404` page with `noindex, nofollow`. The
  app still sends adult titles to their AniList URL instead of generating a share-site link.
- The page has an **Open in AniLove** button (`anilove://anime/<id>` with an Android intent
  fallback) and a **Download APK** button that points at `/download/AniLove.apk` (same-origin
  Worker proxy with a generic binary content type). The GitHub release asset stays attached for
  the in-app updater and release history.
- Signed-in app users get an in-app share sheet (copy link, external share, DM); signed-out
  users go straight to the system share sheet. DM shares send only
  `https://anilist.co/anime/<id>` so AniList renders its own anime card.
