# AniLove for Android

**An AniList client with an Instagram-style inbox that runs on AniList messages.**

[**⬇ Download the latest APK**](https://anilove.us.ci/download/AniLove.apk) · [Privacy policy](https://anilove.us.ci/privacy.html)

Android 7.0+ · about 9.5 MB · free · no ads · no tracking

---

## What this repository is

This repository hosts the signed APK, its checksum, release notes and the public site pages.
There is no source code here.

- **Download** from [anilove.us.ci/download/AniLove.apk](https://anilove.us.ci/download/AniLove.apk).
- **Report a bug** from **Settings → Report to Dev & Support** in the app.
- **Report a security problem privately** — see [SECURITY.md](SECURITY.md). Never post tokens
  or private messages in a public issue.
- **Read about your data** in the [privacy policy](https://anilove.us.ci/privacy.html).

Every release is built from the same codebase and signed with the same certificate, so a new
version installs straight over the old one and keeps your data.

## What it does

AniLove is a full AniList client, not a companion app:

- **Lists and tracking** — anime and manga lists, scores, progress, status, favourites, activity,
  seasonal charts, airing schedules and search.
- **Messaging** — an inbox with conversations, replies, reactions, edited messages, seen marks and
  deletion. Messages are stored on AniList as ordinary AniList messages, so they keep working in
  a browser too.
- **GIFs and stickers** — Tenor search, one tap to send. Stickers are rendered without a chat
  bubble so transparent artwork stays transparent.
- **Episode streaming** — play from the sources you choose, in a native player with subtitles,
  gestures, picture-in-picture and offline downloads.
- **Fan Arts** — a searchable, full-screen gallery of character artwork with favourites and
  save-to-phone.
- **Schedule** — this week's airing times, episode numbers and an upcoming view.
- **Watch Order** — a release-order timeline for long franchises, split into main story, movies,
  specials and OVAs, with progress and direct episode links.
- **Discover** — character art, wallpapers and quotes from public providers.
- **Support & reports** — send a message to the developer or a structured bug report from
  Settings → Report to Dev & Support.

There is no AniLove account and no sign-up. The app talks directly to AniList and, only when you
use the matching feature, to the public services listed further down.

## Requirements

| | |
| --- | --- |
| Android | 7.0 (API 24) or newer |
| Storage | about 40 MB installed; episodes you download use more |
| Account | an [AniList](https://anilist.co) account — the only way to sign in |
| Play Store | not required, and not used |

## Installing

1. **Download `AniLove.apk`** from [anilove.us.ci/download/AniLove.apk](https://anilove.us.ci/download/AniLove.apk).
2. **Open the file.** Android will ask permission to install from your browser or file manager.
   Approve it once, then tap **Install**. If Play Protect shows a warning about an unknown
   developer, that is expected for sideloaded apps — see [verifying the download](#verifying-the-download).
3. **Open AniLove and sign in with AniList.** Sign-in happens on AniList's own page; the app
   never sees your password.

### One-time note for anyone who used a build before v1.3

Earlier test builds were signed with a different key. Android will refuse to update across that
change, so uninstall the old app first. That also clears the locally saved AniList session, so
sign in once again. Every release from v1.3 onward uses the permanent key and updates normally.

## Updates

- New versions install over the old one and keep your lists, chats, settings and sign-in.
- AniLove checks for updates in-app on launch; open **Settings → App Updates** to check or install.
- Android itself verifies the signing certificate on every install. An APK signed by anyone else
  is rejected, even if it has the same package name.

## Signing in

AniLove uses AniList's OAuth page and one scope: your AniList account. There is no password
field inside the app.

- Your token is stored in app-private storage.
- Android cloud backup is disabled for the app, so the token is not copied off the device.
- You can revoke access at any time at [anilist.co/settings/apps](https://anilist.co/settings/apps).

## Permissions

The APK requests five Android permissions plus one app-private signature permission:

| Permission | Why |
| --- | --- |
| `INTERNET` | Talk to AniList and the services below |
| `ACCESS_NETWORK_STATE` | Know whether a connection exists before retrying |
| `FOREGROUND_SERVICE` | Keep an episode download or upload alive when you leave the app |
| `FOREGROUND_SERVICE_DATA_SYNC` | Declare that foreground work as data transfer (Android 14+) |
| `POST_NOTIFICATIONS` | Show download progress and new-message alerts (Android 13+; you can decline) |
| `com.anilove.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | Internal AndroidX permission so only this app can send it its own broadcasts |

Not requested: contacts, calendars, SMS, call logs, location, camera, microphone, body sensors,
the photo library, or "install unknown apps" (the app cannot install anything by itself). A
screenshot is only read if you choose to attach one to a diagnostic report through Android's own
picker, which hands the app only the single image you select.

## What the app connects to

These are the real destinations:

| Destination | When | What leaves the device |
| --- | --- | --- |
| `graphql.anilist.co`, `anilist.co`, `s4.anilist.co` | Always, once signed in | Your API requests and token; your IP |
| `tenor.com` | You open the GIF picker | Your search words |
| `api.jikan.moe` | Anime/manga details, news, schedules | The title or ID being viewed |
| `api.ani.zip` | Episode metadata | Show/season |
| Streaming providers you select | You press play | Ordinary web requests; those sites see your IP and may set cookies in the player |
| Image, wallpaper and quote APIs | You open those screens | Ordinary image requests; no account data |
| AniLove diagnostics service | Throttled daily usage sync, crash/freeze reports, and reports or support messages you send | Random install ID, profile display name, account mode, app/OS/device metadata, counters, redacted logs, report/support content |

All traffic is HTTPS. Cleartext HTTP is blocked at the platform level.

## Privacy in one paragraph

AniLove records privacy-first, local-first diagnostics and sends them to a Cloudflare Worker and
D1 database unless you turn sharing off in Settings → Diagnostics. The developer never receives
your AniList token, email address, raw IP address, chat/search text or AniList user ID. Your
AniList account is handled by AniList. Full details, including every category of local data and
every third party, are in the **[privacy policy](https://anilove.us.ci/privacy.html)**.

## Verifying the download

Every release lists the APK's SHA-256 in its notes. On Windows:

```powershell
certutil -hashfile AniLove.apk SHA256
```

On macOS or Linux:

```sh
shasum -a 256 AniLove.apk
```

The result must match the release notes exactly. To check who signed it (Android SDK build-tools):

```sh
apksigner verify --print-certs AniLove.apk
```

The certificate SHA-256 must always be:

```
E3:04:A1:D5:2A:6D:27:29:FF:A0:4B:2F:6A:F7:7B:84:3E:CA:C9:99:10:23:A6:E1:99:AE:57:9C:CD:48:00:24
```

If either value differs, do not install the file. A certificate fingerprint is public by design:
it can verify a build, but it cannot be used to sign one.

## FAQ

**Is AniLove on the Play Store?**
No. It is distributed here as a signed APK, on purpose: no store account, no store services, no
store review, and updates that do not depend on a store listing.

**Does it need root, Xposed or a patched Android?**
No. A normal Android 7.0+ phone is enough.

**Why does Android warn me about this file?**
Android warns about any app that did not come from a store. Verify the checksum and certificate
above if you want certainty.

**Does it track me?**
AniLove sends privacy-first daily diagnostics, crash reports and any report or support message
you choose to send; you can turn diagnostics off at any time in Settings → Diagnostics. There
are no ads and no advertising ID.

**What happens if I uninstall it?**
Local settings, cached chats and the saved AniList sign-in are removed. Your AniList lists and
messages stay on AniList.

**Why is the APK not tiny?**
It bundles a native video player (AndroidX Media3) and the WebView app shell. About 9.5 MB is
the honest cost of those features.

**Is this affiliated with AniList, Tenor or MyAnimeList?**
No. AniLove is an unofficial, independent client.

## Reporting a problem

Open **Settings → Report to Dev & Support** in the app and include:

- app version (Settings → About) and Android version;
- what you expected and what happened;
- steps that reproduce it, if you know them.

For anything security-related, please use the private report described in
[SECURITY.md](SECURITY.md). Never post tokens, email addresses or private messages publicly.
Revoke the affected access first if a credential may have leaked.

## Disclaimer

AniLove is an unofficial client. It is not affiliated with, endorsed by or sponsored by AniList,
Tenor or MyAnimeList. Streaming sources are third-party websites reached from the app;
AniLove hosts no video and no media. Use the app and those sources in accordance with the laws
and terms that apply to you.
