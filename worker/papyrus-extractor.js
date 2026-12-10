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

async function handleWeb(targetUrl) {
  const res = await fetch(targetUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      Accept: 'text/html,application/xhtml+xml'
    }
  });
  if (!res.ok) return jsonResponse({ error: `Origin returned ${res.status}` }, res.status);
  const html = await res.text();
  return jsonResponse({ html });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);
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
