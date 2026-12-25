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

Adult titles are not explicitly filtered in the share Worker. The app still sends adult
titles to their AniList URL instead of generating a site share link, but a direct
`/anime/<id>` URL will resolve when AniMap has that record.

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

The **Download APK** buttons link to the Dropbox shared link on `www.dropbox.com` with `dl=1`
(`https://www.dropbox.com/scl/fi/.../AniLove.apk?rlkey=...&st=...&dl=1`). Do not use the
`dl.dropboxusercontent.com` form: that direct host serves the APK MIME type and triggers
Chrome's “File might be harmful” warning. The `www.dropbox.com` link redirects to Dropbox's
binary download endpoint (`application/binary` + `Content-Disposition: attachment;
filename="AniLove.apk"`), which Chrome downloads without the warning. The legacy same-origin
route `/download/AniLove.apk` redirects (`302`) to the same `www.dropbox.com` URL so old shared
links keep working.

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

- Unknown IDs return the `404` page with `noindex, nofollow`. Adult titles are not explicitly
  filtered by the Worker; the app still sends adult titles to their AniList URL instead of
  generating a share-site link.
- The page has an **Open in AniLove** button (`anilove://anime/<id>` with an Android intent
  fallback) and a **Download APK** button that points at the Dropbox `dl=1` direct link. The
  GitHub release asset stays attached for the in-app updater and release history.
- Signed-in app users get an in-app share sheet (copy link, external share, DM); signed-out
  users go straight to the system share sheet. DM shares send only
  `https://anilist.co/anime/<id>` so AniList renders its own anime card.
