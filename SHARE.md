# Anime share pages

Shared anime links look like:

```
https://anilove.us.ci/anime/<AniList anime id>
```

The page is rendered server-side by a Cloudflare Pages Function (`functions/anime/[id].js`)
so social apps (WhatsApp, Telegram, Discord, X, Facebook) get the anime title, synopsis and
artwork from real Open Graph / Twitter meta tags. There is no Function for the main landing
page: `docs/index.html` stays static on both GitHub Pages and Cloudflare Pages.

## Hosting

Cloudflare Pages connects to this repository with:

| Setting | Value |
| --- | --- |
| Build command | *(leave empty)* |
| Build output directory | `docs` |
| Functions directory | `functions` (default) |

`docs/_routes.json` sends only `/anime/*` through the Function; every other path is served
as a static file from `docs/`. `docs/_headers` gives `/.well-known/assetlinks.json` the right
content type and no-sniff headers.

Production uses the custom domain `https://anilove.us.ci/` attached to the Cloudflare Pages
project. GitHub Pages still mirrors the static `docs/` files at
`https://anilove-franchise.github.io/AniLove-Android/`, but per-anime share pages need the
Cloudflare Pages domain because GitHub Pages cannot run the Function.

## Changing the share host

The host is intentionally kept in one place per side:

- **App share URL:** `VITE_SHARE_BASE_URL` at web build time (default
  `https://anilove.us.ci`), read by `src/services/share.ts` in the app repo.
- **Android App Links:** the `ANILOVE_SHARE_HOST` Gradle property (default
  `anilove.us.ci`), substituted into `android/app/src/main/AndroidManifest.xml`.
- **Digital Asset Links:** `docs/.well-known/assetlinks.json` is served from the same host
  and contains `com.anilove.app` plus the release signing certificate SHA-256.
- **Canonical / social meta:** `docs/index.html` and `docs/privacy.html`.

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
