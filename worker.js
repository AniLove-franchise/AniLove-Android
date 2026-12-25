/**
 * Cloudflare Worker for the AniLove share site.
 *
 * Static files in `docs/` are served by Workers Static Assets. This script runs first for
 * `/anime/*` (see `assets.run_worker_first` in wrangler.jsonc) and renders the shared
 * anime page:
 *
 * GET /anime/:id
 *
 * Resolves the AniList id once (edge-cached), then renders a real HTML document with
 * per-title Open Graph / Twitter meta tags so WhatsApp, Telegram, Discord, X and
 * Facebook show the anime title, synopsis and artwork instead of a generic link.
 *
 * Metadata comes directly from the animap.id AniList API (no GraphQL, no Vercel):
 * https://animap.id/api/anilist/<id>/raw returns the stored AniList metadata for the id.
 * If animap.id is unreachable, the Worker tries the AniList page directly.
 *
 * Adult titles are not explicitly filtered here: the app sends adult titles to AniList
 * instead of generating a site share link.
 */

const ANIMAP_API = 'https://animap.id/api/anilist';
const ANILIST_SITE = 'https://anilist.co';
const PAGE_USER_AGENT = 'AniLoveShare/1.0 (+https://github.com/AniLove-franchise/AniLove-Android)';
// Browser APK downloads are proxied same-origin at /download/AniLove.apk so the browser
// never navigates to www.dropbox.com (which would open the Dropbox Android app). The Worker
// fetches the APK from the Dropbox mirror (with dl=1; the file is uploaded there by
// AniLove-updates/publish-dropbox.mjs on every release) and falls back to the GitHub release.
// Stream it as a generic binary with an attachment filename, matching Dropbox's /cd/0/get
// endpoint: serving application/vnd.android.package-archive triggers Chrome's "File might be
// harmful" warning on Android, while application/binary downloads cleanly.
const APK_SOURCE_URL =
  'https://www.dropbox.com/scl/fi/m8itjqlxjsupv8xrec8nt/AniLove.apk?rlkey=zxbwxkk89w5xnxjybx8oasg02&st=bsnobmmq&dl=1';
const APK_FALLBACK_URL =
  'https://github.com/AniLove-franchise/AniLove-Android/releases/latest/download/AniLove.apk';
const APK_DOWNLOAD_PATH = '/download/AniLove.apk';
const APK_FILENAME = 'AniLove.apk';
const APK_CONTENT_TYPE = 'application/binary';
const CACHE_TTL_SECONDS = 6 * 60 * 60;
// Bump when the rendered page changes so old Cache API entries are not reused.
const RENDER_CACHE_VERSION = 8;

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeEntities(value) {
  const fromCode = (match, code) => {
    const n = Number(code);
    if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return match;
    try {
      return String.fromCodePoint(n);
    } catch {
      return match;
    }
  };
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => fromCode(match, parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (match, dec) => fromCode(match, parseInt(dec, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function plainText(value, maxLength) {
  const text = decodeEntities(String(value || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length <= maxLength) return text;
  const cut = text.slice(0, Math.max(0, maxLength - 1));
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function pickTitle(media) {
  const t = media && media.title ? media.title : {};
  return (
    (t.english && String(t.english).trim()) ||
    (t.romaji && String(t.romaji).trim()) ||
    (t.userPreferred && String(t.userPreferred).trim()) ||
    (t.native && String(t.native).trim()) ||
    (media && media.id ? `Anime #${media.id}` : 'Anime')
  );
}

function formatLabel(value) {
  if (!value) return '';
  const labels = {
    TV: 'TV',
    TV_SHORT: 'TV Short',
    MOVIE: 'Movie',
    SPECIAL: 'Special',
    OVA: 'OVA',
    ONA: 'ONA',
    MUSIC: 'Music',
  };
  return labels[value] || String(value).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

function statusLabel(value) {
  if (!value) return '';
  const labels = {
    FINISHED: 'Finished',
    RELEASING: 'Airing',
    NOT_YET_RELEASED: 'Upcoming',
    CANCELLED: 'Cancelled',
    HIATUS: 'Hiatus',
  };
  return labels[value] || formatLabel(value);
}

function safeImageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

function safeAniListUrl(media, id) {
  const candidate = safeImageUrl(media && media.siteUrl);
  if (candidate && /anilist\.co/i.test(candidate)) return candidate;
  return `https://anilist.co/anime/${id}`;
}

function pageStyles() {
  return `
    :root {
      --bg: #07080d;
      --panel: #0f1219;
      --panel-2: #141824;
      --line: rgba(255, 255, 255, 0.08);
      --text: #e8ecf4;
      --muted: #97a1b5;
      --pink: #f472b6;
      --pink-strong: #ec4899;
      --green: #34d399;
      --amber: #fbbf24;
      --sky: #7dd3fc;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background:
        radial-gradient(900px 520px at 12% -12%, rgba(236, 72, 153, 0.18), transparent 55%),
        radial-gradient(780px 520px at 96% 2%, rgba(56, 189, 248, 0.11), transparent 52%),
        var(--bg);
      color: var(--text);
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    a { color: var(--pink); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .wrap { width: min(760px, 100%); margin: 0 auto; padding: 0 18px; }
    header { padding: 20px 0 6px; }
    header .wrap { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
    .brand { display: inline-flex; align-items: center; gap: 10px; color: var(--text); font-weight: 800; letter-spacing: -0.02em; font-size: 18px; }
    .brand:hover { text-decoration: none; }
    .dot { width: 28px; height: 28px; border-radius: 9px; background: linear-gradient(135deg, var(--pink), #a855f7); display: inline-flex; align-items: center; justify-content: center; font-size: 15px; color: #14060d; font-weight: 900; }
    .top-link { color: var(--muted); font-size: 13px; font-weight: 600; }
    main { padding: 10px 0 34px; }
    .card {
      background: linear-gradient(180deg, var(--panel-2), var(--panel));
      border: 1px solid var(--line);
      border-radius: 24px;
      overflow: hidden;
      box-shadow: 0 24px 70px rgba(0, 0, 0, 0.45);
    }
    .banner { position: relative; height: 190px; background: #0a0c12; overflow: hidden; }
    .banner img { width: 100%; height: 100%; object-fit: cover; object-position: center; display: block; filter: saturate(1.05); }
    .banner::after {
      content: "";
      position: absolute;
      inset: 0;
      background:
        linear-gradient(180deg, rgba(7, 8, 13, 0.15) 0%, rgba(7, 8, 13, 0.25) 45%, rgba(15, 18, 25, 0.97) 100%),
        linear-gradient(90deg, rgba(7, 8, 13, 0.55), transparent 55%);
    }
    .body { position: relative; padding: 0 20px 22px; margin-top: -72px; z-index: 1; }
    .hero { display: flex; gap: 16px; align-items: flex-end; }
    .poster {
      width: 112px;
      aspect-ratio: 3 / 4;
      border-radius: 16px;
      overflow: hidden;
      flex: 0 0 auto;
      background: #161b26;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.5);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--muted);
      font-weight: 800;
      font-size: 30px;
    }
    .poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .hero-copy { min-width: 0; padding-bottom: 2px; }
    h1 { margin: 0; font-size: clamp(23px, 5.6vw, 36px); line-height: 1.08; letter-spacing: -0.03em; font-weight: 800; overflow-wrap: anywhere; }
    .alt-title { margin: 6px 0 0; color: var(--muted); font-size: 13px; }
    .chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 13px; }
    .chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.01em; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.04); color: #cdd5e4; }
    .chip.score { color: var(--amber); border-color: rgba(251, 191, 36, 0.28); background: rgba(251, 191, 36, 0.09); }
    .chip.airing { color: var(--green); border-color: rgba(52, 211, 153, 0.28); background: rgba(52, 211, 153, 0.09); }
    .chip.genre { color: var(--sky); border-color: rgba(125, 211, 252, 0.22); background: rgba(125, 211, 252, 0.07); font-weight: 600; }
    .synopsis { margin: 16px 0 0; color: #b8c1d4; font-size: 14.5px; line-height: 1.65; }
    .cta { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 46px; padding: 11px 18px; border-radius: 14px; font-weight: 800; font-size: 14.5px; border: 1px solid transparent; transition: transform 0.12s ease, background 0.12s ease; }
    .btn:hover { text-decoration: none; transform: translateY(-1px); }
    .btn-primary { background: var(--pink-strong); color: #1a0710; flex: 1 1 190px; }
    .btn-primary:hover { background: var(--pink); }
    .btn-ghost { background: rgba(255, 255, 255, 0.04); color: var(--text); border-color: var(--line); flex: 0 1 auto; }
    .btn-ghost:hover { background: rgba(255, 255, 255, 0.08); }
    .helper { margin: 10px 0 0; font-size: 12px; color: #6f7a90; }
    .helper strong { color: var(--muted); font-weight: 600; }
    .foot { margin: 18px 0 0; padding-top: 14px; border-top: 1px solid var(--line); font-size: 12px; color: #6f7a90; display: flex; flex-wrap: wrap; gap: 8px 14px; justify-content: space-between; }
    .foot a { color: var(--muted); }
    .empty { padding: 46px 22px 40px; text-align: center; }
    .empty .mark { width: 58px; height: 58px; margin: 0 auto 16px; border-radius: 18px; background: linear-gradient(135deg, var(--pink), #a855f7); display: flex; align-items: center; justify-content: center; color: #14060d; font-size: 28px; font-weight: 900; }
    .empty h1 { font-size: 24px; }
    .empty p { margin: 10px auto 0; max-width: 440px; color: var(--muted); font-size: 14px; }
    .empty .cta { justify-content: center; }
    footer { padding: 0 0 32px; color: #6f7a90; font-size: 12px; text-align: center; }
    @media (max-width: 520px) {
      .wrap { padding: 0 12px; }
      header { padding-top: 14px; }
      .banner { height: 168px; }
      .body { padding: 0 16px 18px; margin-top: -64px; }
      .hero { align-items: flex-end; gap: 13px; }
      .poster { width: 94px; border-radius: 14px; }
      .cta { gap: 8px; }
      .btn { min-height: 44px; padding: 10px 14px; font-size: 14px; }
      .btn-primary { flex-basis: 100%; }
      .btn-ghost { flex: 1 1 140px; }
    }
  `;
}

function shell({ title, headExtra = '', body, status = 200, cacheControl = 'no-store', noindex = false }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
${noindex ? '<meta name="robots" content="noindex, nofollow" />' : '<meta name="robots" content="index, follow" />'}
<meta name="theme-color" content="#07080d" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='18' fill='%23ec4899'/%3E%3Ctext x='32' y='46' font-size='38' text-anchor='middle' font-family='Arial' font-weight='900' fill='%2314060d'%3EA%3C/text%3E%3C/svg%3E" />
${headExtra}
<style>${pageStyles()}</style>
</head>
<body>
<header>
  <div class="wrap">
    <a class="brand" href="/"><span class="dot">A</span> AniLove</a>
    <a class="top-link" href="/">AniList client for Android</a>
  </div>
</header>
<main>
  <div class="wrap">
    ${body}
  </div>
</main>
<footer>
  AniLove is an unofficial AniList client and is not affiliated with AniList.
</footer>
</body>
</html>`;
}

function notFoundPage() {
  return shell({
    title: 'Title unavailable — AniLove',
    noindex: true,
    status: 404,
    headExtra:
      '<meta property="og:site_name" content="AniLove" />\n<meta property="og:title" content="Title unavailable — AniLove" />\n<meta property="og:description" content="This title is not available on AniLove share links." />',
    body: `<section class="card empty">
      <div class="mark">A</div>
      <h1>This title isn’t available</h1>
      <p>The AniLove share link may be invalid, or this title can’t be shared here. Open AniLove to explore anime on AniList.</p>
      <div class="cta">
        <a class="btn btn-primary" href="${APK_DOWNLOAD_PATH}">Download AniLove APK</a>
        <a class="btn btn-ghost" href="/">Learn more</a>
      </div>
    </section>`,
  });
}

function downloadUnavailablePage() {
  return shell({
    title: 'Download temporarily unavailable — AniLove',
    noindex: true,
    status: 503,
    cacheControl: 'no-store',
    headExtra:
      '<meta property="og:site_name" content="AniLove" />\n<meta property="og:title" content="Download temporarily unavailable — AniLove" />',
    body: `<section class="card empty">
      <div class="mark">A</div>
      <h1>Couldn’t start the download</h1>
      <p>The AniLove APK couldn’t be fetched right now. Please try again in a moment.</p>
      <div class="cta">
        <a class="btn btn-primary" href="${APK_DOWNLOAD_PATH}">Try again</a>
        <a class="btn btn-ghost" href="/">Learn more</a>
      </div>
    </section>`,
  });
}

function unavailablePage() {
  return shell({
    title: 'Share page temporarily unavailable — AniLove',
    noindex: true,
    status: 503,
    cacheControl: 'no-store',
    headExtra:
      '<meta property="og:site_name" content="AniLove" />\n<meta property="og:title" content="AniLove" />\n<meta property="og:description" content="AniLove share links for anime titles." />',
    body: `<section class="card empty">
      <div class="mark">A</div>
      <h1>Couldn’t load this title</h1>
      <p>Couldn’t load this title right now. Try again in a moment, or open the app to find it there.</p>
      <div class="cta">
        <a class="btn btn-primary" href="${APK_DOWNLOAD_PATH}">Download AniLove APK</a>
        <a class="btn btn-ghost" href="/">Learn more</a>
      </div>
    </section>`,
  });
}

function renderAnimePage(media, id, origin) {
  const title = pickTitle(media);
  const romaji = media && media.title && media.title.romaji ? String(media.title.romaji).trim() : '';
  const native = media && media.title && media.title.native ? String(media.title.native).trim() : '';
  const altTitle = romaji && romaji !== title ? romaji : native && native !== title ? native : '';
  const pageUrl = `${origin}/anime/${id}`;
  const banner = safeImageUrl(media && media.bannerImage);
  const cover = safeImageUrl(
    media && media.coverImage && (media.coverImage.extraLarge || media.coverImage.large)
  );
  const shareImage = safeImageUrl(media && media.shareImage) || banner || cover;
  const synopsis = plainText(media && media.description, 260);
  const format = formatLabel(media && media.format);
  const status = statusLabel(media && media.status);
  const year = media && (media.seasonYear || (media.startDate && media.startDate.year));
  const score = media && media.averageScore ? `${media.averageScore}%` : '';
  const episodes = media && media.episodes ? `${media.episodes} eps` : '';
  const genres = Array.isArray(media && media.genres) ? media.genres.slice(0, 4) : [];

  const metaBits = [format, year ? String(year) : '', status, episodes, score ? `★ ${score}` : '']
    .filter(Boolean)
    .join(' · ');
  const metaDescription = plainText(
    synopsis ? `${metaBits ? `${metaBits} — ` : ''}${synopsis}` : metaBits || `View ${title} on AniLove.`,
    200
  );

  const pageTitle = `${title} — AniLove`;
  const headExtra = `<meta name="description" content="${escapeHtml(metaDescription)}" />
<link rel="canonical" href="${escapeHtml(pageUrl)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="AniLove" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(metaDescription)}" />
<meta property="og:url" content="${escapeHtml(pageUrl)}" />
${shareImage ? `<meta property="og:image" content="${escapeHtml(shareImage)}" />
<meta property="og:image:alt" content="${escapeHtml(title)} artwork" />` : ''}
<meta name="twitter:card" content="${shareImage ? 'summary_large_image' : 'summary'}" />
<meta name="twitter:title" content="${escapeHtml(title)}" />
<meta name="twitter:description" content="${escapeHtml(metaDescription)}" />
${shareImage ? `<meta name="twitter:image" content="${escapeHtml(shareImage)}" />` : ''}`;

  const chips = [
    format ? `<span class="chip">${escapeHtml(format)}</span>` : '',
    year ? `<span class="chip">${escapeHtml(String(year))}</span>` : '',
    status && status !== format
      ? `<span class="chip${media && media.status === 'RELEASING' ? ' airing' : ''}">${escapeHtml(status)}</span>`
      : '',
    episodes ? `<span class="chip">${escapeHtml(episodes)}</span>` : '',
    score ? `<span class="chip score">★ ${escapeHtml(score)}</span>` : '',
    ...genres.map(genre => `<span class="chip genre">${escapeHtml(genre)}</span>`),
  ]
    .filter(Boolean)
    .join('');

  const poster = cover
    ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(title)} cover" loading="eager" referrerpolicy="no-referrer" />`
    : escapeHtml(title.slice(0, 1).toUpperCase());

  const bannerMarkup = banner
    ? `<div class="banner"><img src="${escapeHtml(banner)}" alt="${escapeHtml(title)} banner" loading="eager" referrerpolicy="no-referrer" /></div>`
    : `<div class="banner" aria-hidden="true"></div>`;

  const body = `<article class="card">
    ${bannerMarkup}
    <div class="body">
      <div class="hero">
        <div class="poster">${poster}</div>
        <div class="hero-copy">
          <h1>${escapeHtml(title)}</h1>
          ${altTitle ? `<p class="alt-title">${escapeHtml(altTitle)}</p>` : ''}
        </div>
      </div>
      <div class="chips">${chips}</div>
      ${synopsis ? `<p class="synopsis">${escapeHtml(synopsis)}</p>` : ''}
      <div class="cta">
        <a class="btn btn-primary" id="open-app" href="anilove://anime/${id}">Open in AniLove</a>
        <a class="btn btn-ghost" href="${APK_DOWNLOAD_PATH}">Download APK</a>
      </div>
      <p class="helper"><strong>AniLove</strong> is a free AniList client for Android. If the app is installed, this link opens it automatically.</p>
      <div class="foot">
        <span><a href="${escapeHtml(safeAniListUrl(media, id))}" rel="noopener">View on AniList</a></span>
        <span><a href="/">About AniLove</a></span>
      </div>
    </div>
  </article>
  <script>
    (function () {
      var id = ${JSON.stringify(String(id))};
      var btn = document.getElementById('open-app');
      var ua = navigator.userAgent || '';
      var android = /Android/i.test(ua);
      var embedded = /wv\\b|WhatsApp|Telegram|FBAN|FBAV|Instagram|Line\\//i.test(ua);
      var chrome = /Chrome\\//i.test(ua) && !/wv\\b/i.test(ua);
      var bot = /bot|crawl|spider|facebookexternalhit|preview|discord|slack|twitter|skype/i.test(ua);

      function openIntent() {
        if (android && chrome) {
          var fallback = encodeURIComponent(window.location.href);
          window.location.href = 'intent://anime/' + id + '#Intent;scheme=anilove;package=com.anilove.app;S.browser_fallback_url=' + fallback + ';end';
        } else {
          window.location.href = 'anilove://anime/' + id;
        }
      }

      if (btn) {
        btn.addEventListener('click', function (event) {
          event.preventDefault();
          openIntent();
        });
      }

      // The Android App Link normally opens the app before this page loads. This handles
      // Chrome when verification was skipped or the link was pasted, but never runs in
      // social in-app browsers or for link-preview crawlers.
      if (android && chrome && !embedded && !bot) {
        var key = 'anilove_share_open_' + id;
        try {
          if (!window.sessionStorage.getItem(key)) {
            window.sessionStorage.setItem(key, '1');
            window.setTimeout(openIntent, 350);
          }
        } catch (err) {
          // Storage blocked: keep the manual button.
        }
      }
    })();
  </script>`;

  return shell({
    title: pageTitle,
    headExtra,
    body,
    status: 200,
    cacheControl: `public, max-age=0, s-maxage=${CACHE_TTL_SECONDS}, stale-while-revalidate=86400`,
  });
}

function htmlResponse(html, status, cacheControl) {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': cacheControl || 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'content-security-policy':
        "default-src 'none'; img-src https://s4.anilist.co https://*.anilist.co data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

function parseMetaTags(html) {
  const tags = {};
  const metaRe = /<meta\b[^>]*>/gi;
  let match;
  while ((match = metaRe.exec(html))) {
    const attrs = {};
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let attr;
    while ((attr = attrRe.exec(match[0]))) {
      const name = attr[1].toLowerCase();
      const value = attr[2] !== undefined ? attr[2] : attr[3] !== undefined ? attr[3] : attr[4];
      if (attrs[name] === undefined) attrs[name] = value;
    }
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content !== undefined && tags[key] === undefined) {
      tags[key] = decodeEntities(attrs.content);
    }
  }
  return tags;
}

function parseJsonLd(html) {
  const scriptRe = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const candidates = [];
  let match;
  while ((match = scriptRe.exec(html))) {
    try {
      const data = JSON.parse(match[1]);
      if (Array.isArray(data)) candidates.push(...data);
      else if (data) candidates.push(data);
    } catch {
      // Ignore malformed JSON-LD; the Open Graph tags are enough for the card.
    }
  }
  for (const item of candidates) {
    const main = item && item.mainEntity;
    if (Array.isArray(main) && main.length) return main[0];
    if (main && typeof main === 'object') return main;
    if (item && item.name) return item;
  }
  return null;
}

function firstAnimeImage(html, kind) {
  const re = new RegExp(`https://s4\\.anilist\\.co/[^"'\\s<>]*/anime/${kind}/[^"'\\s<>]+`, 'i');
  const match = html.match(re);
  return match ? safeImageUrl(match[0].replace(/&amp;/g, '&')) : '';
}

const FORMAT_BY_LD_TYPE = {
  TVSeries: 'TV',
  Movie: 'MOVIE',
  TVShort: 'TV_SHORT',
  VideoGame: 'GAME',
};

function detectFormat(html, main) {
  const mapped = main && FORMAT_BY_LD_TYPE[main['@type']];
  if (mapped) return mapped;
  const match = html.match(/[?&](?:amp;)?format=([A-Z_]+)/);
  return match ? match[1] : '';
}

function parseAniListPage(html, id) {
  const meta = parseMetaTags(html);
  const main = parseJsonLd(html) || {};
  const title = String(meta['og:title'] || main.name || '').trim();
  if (!title) return null;

  const startDate = typeof main.startDate === 'string' ? main.startDate : '';
  const startYear = /^\d{4}/.test(startDate) ? Number(startDate.slice(0, 4)) : null;
  const rawScore = main.aggregateRating && Number(main.aggregateRating.ratingValue);
  const averageScore = Number.isFinite(rawScore) && rawScore > 0 ? Math.round(rawScore) : null;
  const rawEpisodes = Number(main.numberOfEpisodes);
  const episodes = Number.isFinite(rawEpisodes) && rawEpisodes > 0 ? rawEpisodes : null;
  const mainImage = Array.isArray(main.image) ? main.image[0] : main.image;
  const cover = safeImageUrl(mainImage) || firstAnimeImage(html, 'cover');
  const banner = firstAnimeImage(html, 'banner');
  const shareImage =
    safeImageUrl(meta['og:image']) || safeImageUrl(`https://img.anili.st/media/${id}`);
  const alternateNames = Array.isArray(main.alternateName)
    ? main.alternateName.filter(Boolean).map(String)
    : [];
  const genres = Array.isArray(main.genre) ? main.genre.filter(Boolean).map(String) : [];
  const studio =
    (Array.isArray(main.productionCompany) && main.productionCompany[0] && main.productionCompany[0].name) ||
    (Array.isArray(main.creator) && main.creator[0] && main.creator[0].name) ||
    '';

  return {
    id,
    title: {
      english: title,
      romaji: main.name ? String(main.name) : '',
      native: alternateNames[0] || '',
    },
    description: String(meta['og:description'] || main.description || ''),
    coverImage: { extraLarge: cover, large: cover },
    bannerImage: banner,
    shareImage,
    format: detectFormat(html, main),
    episodes,
    status: '',
    seasonYear: startYear,
    startDate: { year: startYear },
    averageScore,
    genres,
    studio,
    isAdult: false,
    siteUrl: safeImageUrl(meta['og:url']) || `https://anilist.co/anime/${id}`,
  };
}

async function fetchAniListPage(id) {
  const response = await fetch(`${ANILIST_SITE}/anime/${id}`, {
    headers: {
      accept: 'text/html,application/xhtml+xml',
      'user-agent': PAGE_USER_AGENT,
    },
  });

  if (response.status === 404) return { notFound: true };
  if (!response.ok) throw new Error(`AniList page HTTP ${response.status}`);

  const html = await response.text();
  const media = parseAniListPage(html, id);
  if (!media) throw new Error('AniList page has no Open Graph metadata');
  return { media, source: 'anilist-page' };
}

async function fetchFromAnimap(id) {
  const response = await fetch(`${ANIMAP_API}/${id}/raw`, {
    headers: {
      accept: 'application/json',
      'user-agent': PAGE_USER_AGENT,
    },
  });

  if (response.status === 404) return { notFound: true };
  if (!response.ok) throw new Error(`AniMap API HTTP ${response.status}`);

  const media = await response.json();
  if (!media || Number(media.id) !== id) return { notFound: true };
  media.shareImage = `https://img.anili.st/media/${id}`;
  return { media, source: 'animap' };
}

async function fetchMedia(id) {
  let animapError = null;
  try {
    return await fetchFromAnimap(id);
  } catch (err) {
    animapError = err;
  }

  try {
    return await fetchAniListPage(id);
  } catch (err) {
    const animapMessage = animapError && animapError.message ? animapError.message : 'unknown error';
    const pageMessage = err && err.message ? err.message : 'unknown error';
    throw new Error(`AniMap API failed (${animapMessage}); page failed (${pageMessage})`);
  }
}

async function handleApkDownload(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  const upstreamHeaders = {
    accept: '*/*',
    'user-agent': PAGE_USER_AGENT,
  };
  const range = request.headers.get('range');
  if (range) upstreamHeaders.range = range;

  async function fetchApk(url) {
    const res = await fetch(url, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }

  let upstream;
  try {
    upstream = await fetchApk(APK_SOURCE_URL);
  } catch (dropboxError) {
    console.error(
      '[share] Dropbox APK fetch failed, trying GitHub release:',
      dropboxError && dropboxError.message ? dropboxError.message : dropboxError
    );
    try {
      upstream = await fetchApk(APK_FALLBACK_URL);
    } catch (githubError) {
      console.error(
        '[share] APK download failed:',
        githubError && githubError.message ? githubError.message : githubError
      );
      return htmlResponse(downloadUnavailablePage(), 503, 'no-store');
    }
  }

  const headers = new Headers();
  headers.set('content-type', APK_CONTENT_TYPE);
  headers.set('content-disposition', `attachment; filename="${APK_FILENAME}"`);
  headers.set('cache-control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=60');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('accept-ranges', upstream.headers.get('accept-ranges') || 'bytes');
  const contentLength = upstream.headers.get('content-length');
  if (contentLength) headers.set('content-length', contentLength);
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) headers.set('content-range', contentRange);

  if (request.method === 'HEAD') {
    return new Response(null, { status: upstream.status, headers });
  }
  if (!upstream.body) {
    return htmlResponse(downloadUnavailablePage(), 503, 'no-store');
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

async function handleAnimeRequest(request, rawId, ctx, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  const id = Number(rawId);
  if (!/^\d{1,9}$/.test(String(rawId || '')) || !Number.isInteger(id) || id <= 0) {
    return htmlResponse(notFoundPage(), 404, 'no-store');
  }

  const origin = new URL(request.url).origin;
  const cacheKey = new Request(`${origin}/anime/${id}?render=${RENDER_CACHE_VERSION}`, {
    method: 'GET',
  });
  let cache = null;
  try {
    if (typeof caches !== 'undefined' && caches.default) cache = caches.default;
  } catch {
    cache = null;
  }

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('x-anilove-cache', 'HIT');
        return new Response(request.method === 'HEAD' ? null : cached.body, {
          status: cached.status,
          headers,
        });
      }
    } catch {
      // Cache API is an optimization only.
    }
  }

  let result;
  try {
    result = await fetchMedia(id);
  } catch (err) {
    console.error('[share] anime metadata lookup failed:', err && err.message ? err.message : err);
    const response = htmlResponse(unavailablePage(), 503, 'no-store');
    response.headers.set('retry-after', '120');
    return response;
  }

  if (!result || result.notFound || !result.media) {
    return htmlResponse(notFoundPage(), 404, 'no-store');
  }

  const cacheControl = `public, max-age=0, s-maxage=${CACHE_TTL_SECONDS}, stale-while-revalidate=86400`;
  const html = renderAnimePage(result.media, id, origin);
  const response = htmlResponse(html, 200, cacheControl);
  response.headers.set('x-anilove-cache', 'MISS');
  if (result.source) response.headers.set('x-anilove-source', result.source);

  if (cache) {
    const toCache = response.clone();
    const put = cache.put(cacheKey, toCache).catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
  }

  if (request.method === 'HEAD') {
    return new Response(null, { status: response.status, headers: response.headers });
  }
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/anime\/([^/]+)\/?$/);

    if (match) {
      let rawId = match[1];
      try {
        rawId = decodeURIComponent(rawId);
      } catch {
        // Keep the raw segment; validation below returns the 404 page.
      }
      return handleAnimeRequest(request, rawId, ctx, env);
    }

    if (url.pathname === '/anime' || url.pathname.startsWith('/anime/')) {
      return htmlResponse(notFoundPage(), 404, 'no-store');
    }

    if (url.pathname === APK_DOWNLOAD_PATH) {
      return handleApkDownload(request);
    }

    if (url.pathname === '/download' || url.pathname.startsWith('/download/')) {
      return new Response('Not found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    // Static assets are normally served before this script runs (run_worker_first only
    // covers /anime/* and /download/*). This fallback handles missing assets and non-GET
    // requests.
    return env.ASSETS.fetch(request);
  },
};
