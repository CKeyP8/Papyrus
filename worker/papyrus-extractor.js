/**
 * Papyrus Free-Tier Link Extractor (Cloudflare Worker)
 * Free tier: 100,000 requests/day = $0/month.
 *
 * Handles CORS-free extraction for:
 *  - X (Twitter) posts, X Articles & upward self-threads (via api.fxtwitter.com)
 *  - Reddit posts + top comments + cover preview (via Reddit public JSON)
 *  - Medium, Substack & general webpages (returns clean HTML + og:image for client Readability)
 *
 * Deploy:
 *   cd worker && npx wrangler deploy
 * Then paste the deployed *.workers.dev URL into Papyrus -> Settings.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
  });
}

async function handleReddit(targetUrl) {
  // Follow redd.it / share (/s/...) redirects first
  const headRes = await fetch(targetUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'PapyrusReader/1.0 (Personal iOS PWA)' }
  });
  const finalUrl = headRes.url.split('?')[0].replace(/\/+$/, '');
  const jsonUrl = finalUrl.endsWith('.json') ? finalUrl : `${finalUrl}.json?raw_json=1`;

  const res = await fetch(jsonUrl, {
    headers: { 'User-Agent': 'PapyrusReader/1.0 (Personal iOS PWA)' }
  });
  if (!res.ok) return jsonResponse({ error: `Reddit returned ${res.status}` }, res.status);
  const data = await res.json();
  const post = data?.[0]?.data?.children?.[0]?.data;
  if (!post) return jsonResponse({ error: 'Could not read Reddit post payload' }, 422);

  let coverImage;
  const preview = post.preview?.images?.[0]?.source?.url;
  if (typeof preview === 'string' && preview.startsWith('http')) {
    coverImage = preview.replace(/&amp;/g, '&');
  } else if (typeof post.url === 'string' && /\.(jpe?g|png|webp)$/i.test(post.url)) {
    coverImage = post.url;
  }

  const paragraphs = [];
  if (coverImage) {
    paragraphs.push({ id: `rd-cover-${Date.now()}`, text: '', imageUrl: coverImage });
  }
  if (typeof post.selftext === 'string' && post.selftext.trim()) {
    post.selftext
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((text, i) => paragraphs.push({ id: `rd-p-${i}`, text }));
  } else if (post.url) {
    paragraphs.push({ id: 'rd-link', text: `Linked URL: ${post.url}` });
  }

  const rawComments = data?.[1]?.data?.children || [];
  const comments = [];
  for (const ch of rawComments.slice(0, 24)) {
    const c = ch?.data;
    if (!c?.body || c.body === '[deleted]' || c.body === '[removed]') continue;
    comments.push({
      id: `rd-c-${c.id}`,
      author: `u/${c.author || 'anon'}`,
      points: typeof c.score === 'number' ? `${c.score} pts` : undefined,
      text: String(c.body).trim()
    });
  }

  return jsonResponse({
    platform: 'reddit',
    title: post.title || 'Reddit Post',
    author: `${post.subreddit_name_prefixed || 'Reddit'} · u/${post.author || 'unknown'}`,
    subtitle: `${post.score ?? 0} upvotes · ${post.num_comments ?? comments.length} comments`,
    coverImage,
    paragraphs,
    comments
  });
}

function isBlockedHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

async function handleImageProxy(targetUrl) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return jsonResponse({ error: 'Invalid image URL' }, 400);
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || isBlockedHost(parsed.hostname)) {
    return jsonResponse({ error: 'Image URL not allowed' }, 400);
  }
  const res = await fetch(targetUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      Accept: 'image/avif,image/webp,image/*,*/*;q=0.8'
    }
  });
  if (!res.ok) return new Response('Upstream image error', { status: res.status, headers: CORS_HEADERS });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().startsWith('image/')) {
    return jsonResponse({ error: 'URL did not return an image' }, 415);
  }
  const len = Number(res.headers.get('content-length') || '0');
  if (len > 10 * 1024 * 1024) {
    return jsonResponse({ error: 'Image too large' }, 413);
  }
  return new Response(res.body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

/** Site banners, avatars and sprites are never the article photo. */
const SKIP_IMAGE = /(?:^|[/_.\-])(?:logo|icon|avatar|sprite|placeholder|badge|favicon|pixel|spacer|1x1)(?:[/_.\-?&=]|$)/i;

function metaContent(html, patterns) {
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match && match[1]) return match[1].replace(/&amp;/g, '&').trim();
  }
  return undefined;
}

function absolute(value, base) {
  if (!value) return undefined;
  try {
    const url = new URL(value.replace(/&amp;/g, '&'), base);
    return /^https?:$/.test(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** The largest candidate in a srcset, resolved against the page. */
function srcsetUrl(srcset, base) {
  if (!srcset) return undefined;
  let best;
  for (const part of srcset.split(/,\s+|,(?=https?:\/\/)/i)) {
    const [url, desc] = part.trim().split(/\s+/);
    if (!url) continue;
    const score = desc?.endsWith('w')
      ? parseInt(desc, 10) || 0
      : desc?.endsWith('x')
        ? (parseFloat(desc) || 1) * 400
        : 100;
    if (!best || score > best.score) best = { url, score };
  }
  return best ? absolute(best.url, base) : undefined;
}

/** Best-effort picture list, used when the client has no DOM to parse (JSON mode). */
function imagesFromHtml(html, base) {
  const found = [];
  const add = (value) => {
    const url = absolute(value, base);
    if (url && !SKIP_IMAGE.test(url) && !/\.svg(?:[?#]|$)/i.test(url) && !found.includes(url)) found.push(url);
  };
  add(
    metaContent(html, [
      /<meta[^>]+property=["']og:image:secure_url["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+name=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i
    ])
  );
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const src =
      srcsetUrl(tag.match(/srcset=["']([^"']+)["']/i)?.[1], base) ||
      srcsetUrl(tag.match(/data-srcset=["']([^"']+)["']/i)?.[1], base) ||
      tag.match(/data-src=["']([^"']+)["']/i)?.[1] ||
      tag.match(/data-lazy-src=["']([^"']+)["']/i)?.[1] ||
      tag.match(/data-original=["']([^"']+)["']/i)?.[1] ||
      tag.match(/\ssrc=["']([^"']+)["']/i)?.[1];
    if (!src) continue;
    const width = Number(tag.match(/width=["']?(\d+)/i)?.[1] || 0);
    const height = Number(tag.match(/height=["']?(\d+)/i)?.[1] || 0);
    if ((width && width < 160) || (height && height < 100)) continue;
    add(src);
    if (found.length >= 14) break;
  }
  return found;
}

async function handleWeb(targetUrl) {
  const res = await fetch(targetUrl, {
    redirect: 'follow',
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return jsonResponse({ error: `Origin returned ${res.status}` }, res.status);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  const html = await res.text();
  if (type && !/html|xml|text\/plain/.test(type)) {
    return jsonResponse({ error: `Origin returned ${type}` }, 415);
  }
  const title = metaContent(html, [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
    /<title[^>]*>([^<]+)<\/title>/i
  ]);
  const coverCandidates = imagesFromHtml(html, res.url || targetUrl);
  // The client needs the post-redirect URL so relative pictures resolve correctly.
  return jsonResponse({
    html,
    title,
    resolvedUrl: res.url || targetUrl,
    coverImage: coverCandidates[0],
    coverCandidates
  });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);
    const imgTarget = reqUrl.searchParams.get('img');
    if (imgTarget) {
      try {
        return await handleImageProxy(imgTarget);
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : 'Image proxy failed' }, 502);
      }
    }

    const target = reqUrl.searchParams.get('url');
    if (!target || !/^https?:\/\//i.test(target)) {
      return jsonResponse({ error: 'Provide ?url=https://...' }, 400);
    }

    try {
      const parsed = new URL(target);
      const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

      if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') {
        return await handleReddit(target);
      }
      return await handleWeb(target);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Extraction failed' }, 500);
    }
  }
};
