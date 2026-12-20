import { Readability } from '@mozilla/readability';
import { sanitizeCoverUrl } from '../platform/cover';
import type { CommentItem, PapyrusDocument, PlatformSource, TextParagraph } from './types';

export function detectPlatform(rawUrl: string): PlatformSource {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (
      host === 'x.com' ||
      host === 'mobile.x.com' ||
      host === 'twitter.com' ||
      host.endsWith('.twitter.com') ||
      host === 'fxtwitter.com' ||
      host === 'vxtwitter.com' ||
      host === 'fixupx.com'
    ) {
      return 'x';
    }
    if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') {
      return 'reddit';
    }
    if (host === 'news.ycombinator.com') {
      return 'hn';
    }
    if (host === 'medium.com' || host.endsWith('.medium.com')) {
      return 'medium';
    }
    if (host === 'substack.com' || host.endsWith('.substack.com')) {
      return 'substack';
    }
    return 'web';
  } catch {
    return 'web';
  }
}

function estimateReadTime(paragraphs: TextParagraph[]): string {
  const words = paragraphs.reduce((acc, p) => acc + p.text.split(/\s+/).filter(Boolean).length, 0);
  return `${Math.max(1, Math.round(words / 220))} min`;
}

function htmlToParagraphs(html: string, idPrefix: string): TextParagraph[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const out: TextParagraph[] = [];
  let idx = 0;

  doc.body.querySelectorAll('h1, h2, h3, h4, p, blockquote, li, pre, img').forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'img') {
      const src = el.getAttribute('src');
      if (src && src.startsWith('http')) {
        out.push({
          id: `${idPrefix}-img-${idx++}`,
          text: el.getAttribute('alt')?.trim() || '',
          imageUrl: src,
          imageCaption: el.getAttribute('alt')?.trim() || undefined
        });
      }
      return;
    }
    if (tag === 'p' && el.closest('blockquote, li')) return;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length < 2) return;
    out.push({
      id: `${idPrefix}-p-${idx++}`,
      text,
      isHeading: tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4',
      isQuote: tag === 'blockquote'
    });
  });

  return out;
}

const TINY_IMAGE_PATTERN =
  /(?:resize:fill:(?:16|24|32|36|40|48):|\/w_(?:16|24|32|36|40|48),|[?&](?:w|width|s)=(?:16|24|32|36|40|48)(?:&|$))/i;

function normalizeImageUrl(raw: unknown, pageUrl?: string): string | undefined {
  if (raw && typeof raw === 'object') {
    const image = raw as Record<string, unknown>;
    raw = image.url || image.src || image.contentUrl;
  }
  if (typeof raw !== 'string') return undefined;
  let cleaned = raw.trim().replace(/&amp;/g, '&');
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:')) return undefined;
  if (cleaned.startsWith('//')) cleaned = `https:${cleaned}`;
  if (!/^https?:\/\//i.test(cleaned)) {
    if (!pageUrl) return undefined;
    try {
      cleaned = new URL(cleaned, pageUrl).toString();
    } catch {
      return undefined;
    }
  }
  const safe = sanitizeCoverUrl(cleaned);
  if (!safe) return undefined;
  const lower = safe.toLowerCase();
  if (
    lower.endsWith('.svg') ||
    lower.includes('.svg?') ||
    lower.includes('favicon') ||
    lower.includes('apple-touch-icon') ||
    lower.includes('/emoji/') ||
    lower.includes('twemoji') ||
    lower.includes('gravatar.com/avatar') ||
    lower.includes('profile_images') ||
    /(?:^|[/.?&=_-])1x1(?:$|[/.?&=_-])/.test(lower) ||
    lower.includes('pixel.gif') ||
    lower.includes('spacer.gif') ||
    lower.includes('blank.gif') ||
    lower.includes('doubleclick.net') ||
    lower.includes('scorecardresearch') ||
    lower.includes('googlesyndication') ||
    TINY_IMAGE_PATTERN.test(safe)
  ) {
    return undefined;
  }
  return safe;
}

function imageUrls(values: unknown[], pageUrl: string): string[] {
  const urls = values.flat().map((value) => normalizeImageUrl(value, pageUrl));
  return [...new Set(urls.filter((url): url is string => !!url))];
}

let metadataRetryAt = 0;

// Request the article element alongside metadata for web links. It can supply
// both the lead photo and readable text when the Markdown service is unavailable.
async function fetchMetadata(targetUrl: string, includeArticle = false) {
  if (Date.now() < metadataRetryAt) return undefined;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), includeArticle ? 9000 : 5500);
  try {
    const article = includeArticle ? '&data.article.selector=article%2Cmain&data.article.attr=html' : '';
    const res = await fetch(
      `https://api.microlink.io/?url=${encodeURIComponent(targetUrl)}&audio=false&video=false&iframe=false${article}`,
      { signal: controller.signal }
    );
    if (res.status === 429) {
      // Stop a batch of background repairs from repeatedly hitting a rate limit.
      const retryAfter = res.headers.get('retry-after');
      metadataRetryAt = retryAfter && !Number.isFinite(Number(retryAfter))
        ? Date.parse(retryAfter) || Date.now() + 60000
        : Date.now() + (Number(retryAfter) || 60) * 1000;
    }
    if (!res.ok) return undefined;
    const { data } = await res.json();
    const img = data?.image;
    return {
      title: typeof data?.title === 'string' ? data.title : undefined,
      html: typeof data?.article === 'string' ? data.article : undefined,
      image: img?.width < 100 || img?.height < 80 ? undefined : normalizeImageUrl(img, targetUrl)
    };
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function fetchOgCoverFallback(targetUrl: string) {
  return (await fetchMetadata(targetUrl))?.image;
}

function firstSrcsetUrl(srcset: string | null): string | null {
  if (!srcset) return null;
  let best: { url: string; score: number } | null = null;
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
  return best?.url ?? null;
}

function extractImages(doc: Document, pageUrl: string): string[] {
  const images = new Set<string>();
  const add = (value: unknown) => {
    const url = normalizeImageUrl(value, pageUrl);
    if (url) images.add(url);
  };
  const selectors = [
    'meta[property="og:image:secure_url"]',
    'meta[property="og:image"]',
    'meta[property="og:image:url"]',
    'meta[name="og:image"]',
    'meta[property="twitter:image"]',
    'meta[property="twitter:image:src"]',
    'meta[name="twitter:image:src"]',
    'meta[name="twitter:image"]',
    'meta[itemprop="image"]',
    'link[rel="image_src"]'
  ];
  for (const sel of selectors) {
    for (const el of doc.querySelectorAll(sel)) add(el.getAttribute('content') || el.getAttribute('href'));
  }
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const json = JSON.parse(script.textContent || '');
      for (const entry of [json].flat().flatMap((o) => o?.['@graph'] || o)) {
        for (const image of [entry?.image, entry?.primaryImageOfPage].flat())
          add(image?.url || image?.contentUrl || image);
      }
    } catch {
      /* Skip malformed embedded metadata. */
    }
  }
  // A comma selector alone uses document order and can put site logos before the lead photo.
  for (const img of new Set([...doc.querySelectorAll('article img, main img'), ...doc.querySelectorAll('img')])) {
    if (images.size >= 12) break;
    if (/avatar|profile|logo|badge|emoji/i.test([img.className, img.getAttribute('alt')].join(' '))) continue;
    const w = Number(img.getAttribute('width') || '0');
    const h = Number(img.getAttribute('height') || '0');
    if ((w > 0 && w < 120) || (h > 0 && h < 80)) continue;
    const picture = img.closest('picture');
    for (const source of picture?.querySelectorAll('source') || []) {
      add(firstSrcsetUrl(source.getAttribute('srcset') || source.getAttribute('data-srcset')));
    }
    add(firstSrcsetUrl(img.getAttribute('srcset') || img.getAttribute('data-srcset')));
    for (const attr of ['data-src', 'data-lazy-src', 'data-original', 'src']) add(img.getAttribute(attr));
  }
  return [...images];
}

function parseTweetId(rawUrl: string): { user: string; id: string } | null {
  const match = rawUrl.match(
    /(?:(?:mobile\.)?x\.com|(?:mobile\.)?twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)\/([^/?#]+)\/status\/(\d+)/i
  );
  if (!match) return null;
  return { user: match[1], id: match[2] };
}

/**
 * Fetches X post / X Article / upward self-thread via api.fxtwitter.com ($0 public JSON).
 * Walking `replying_to_status` upward reconstructs multi-tweet threads when the user shares the last tweet!
 */
async function fetchXDirect(rawUrl: string, idPrefix: string): Promise<PapyrusDocument> {
  const info = parseTweetId(rawUrl);
  if (!info) throw new Error('Could not recognize an X post URL (expected x.com/user/status/...).');

  interface FxMediaEntity {
    url?: string;
    type?: string;
    media_info?: {
      original_img_url?: string;
      media_url_https?: string;
      media_url?: string;
      preview_image_url?: string;
      url?: string;
    };
  }
  interface FxTweet {
    id?: string;
    text?: string;
    created_at?: string;
    replying_to?: string | null;
    replying_to_status?: string | null;
    author?: { name?: string; screen_name?: string; avatar_url?: string };
    card?: { image?: { url?: string } };
    media?: {
      photos?: { url: string; altText?: string }[];
      videos?: { thumbnail_url?: string }[];
      external?: { thumbnail_url?: string; url?: string };
      all?: { url?: string; thumbnail_url?: string; type?: string }[];
    };
    media_entities?: FxMediaEntity[] | Record<string, FxMediaEntity>;
    article?: {
      title?: string;
      preview_text?: string;
      cover_media?: FxMediaEntity;
      media_entities?: FxMediaEntity[] | Record<string, FxMediaEntity>;
      content?: { blocks?: { text?: string; type?: string }[] };
    };
    quote?: FxTweet;
  }

  const fetchOne = async (user: string, id: string): Promise<FxTweet> => {
    const res = await fetch(`https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${id}`, {
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`X fetch failed (${res.status})`);
    const data = await res.json();
    if (!data?.tweet) throw new Error('X post was not found or is private.');
    return data.tweet as FxTweet;
  };

  const head = await fetchOne(info.user, info.id);
  const chain: FxTweet[] = [head];

  // Walk upward through same-author reply chain (up to 20 tweets) to unroll threads cleanly!
  let cursor = head;
  let hops = 0;
  while (
    hops < 20 &&
    cursor.replying_to_status &&
    cursor.replying_to?.toLowerCase() === head.author?.screen_name?.toLowerCase()
  ) {
    try {
      const parent = await fetchOne(head.author?.screen_name || info.user, cursor.replying_to_status);
      chain.unshift(parent);
      cursor = parent;
      hops++;
    } catch {
      break;
    }
  }

  const authorHandle = head.author?.screen_name ? `@${head.author.screen_name}` : `@${info.user}`;
  const authorName = head.author?.name || authorHandle;

  // Check if it's an X Article first
  const article = chain[0].article || head.article;
  const paragraphs: TextParagraph[] = [];

  const entityList = (raw?: FxMediaEntity[] | Record<string, FxMediaEntity>): FxMediaEntity[] =>
    !raw ? [] : Array.isArray(raw) ? raw : Object.values(raw);

  const entityImages = (entity?: FxMediaEntity) => {
    const info = entity?.media_info;
    return [
      info?.original_img_url,
      info?.media_url_https,
      info?.media_url,
      info?.preview_image_url,
      info?.url,
      entity?.url
    ];
  };
  const tweetImages = (tw: FxTweet) => [
    ...entityImages(tw.article?.cover_media),
    ...entityList(tw.article?.media_entities).flatMap(entityImages),
    ...(tw.media?.photos || []).map((p) => p.url),
    ...(tw.media?.videos || []).map((v) => v.thumbnail_url),
    tw.card?.image,
    tw.media?.external?.thumbnail_url,
    ...(tw.media?.all || []).flatMap((m) => [
      m.thumbnail_url,
      m.type === 'photo' || m.type === 'image' ? m.url : undefined
    ]),
    ...entityList(tw.media_entities).flatMap(entityImages)
  ];
  const coverCandidates = imageUrls([
    ...entityImages(article?.cover_media),
    ...chain.flatMap(tweetImages),
    ...chain.flatMap((tw) => tw.quote ? tweetImages(tw.quote) : [])
  ], rawUrl);
  let coverImage: string | undefined = coverCandidates[0];

  if (article?.content?.blocks && article.content.blocks.length > 0) {
    article.content.blocks.forEach((b, idx) => {
      const txt = (b.text || '').trim();
      if (!txt) return;
      paragraphs.push({
        id: `${idPrefix}-art-${idx}`,
        text: txt,
        isHeading: b.type?.startsWith('header'),
        isQuote: b.type === 'blockquote'
      });
    });
  } else {
    chain.forEach((tw, idx) => {
      const textBlocks = (tw.text || '')
        .split(/\n{2,}/)
        .map((t) => t.trim())
        .filter(Boolean);

      textBlocks.forEach((txt, sub) => {
        paragraphs.push({
          id: `${idPrefix}-t${idx}-${sub}`,
          text: txt
        });
      });

      const photos = tw.media?.photos || [];
      photos.forEach((ph, pi) => {
        const safePhoto = normalizeImageUrl(ph.url, rawUrl);
        if (!safePhoto) return;
        if (!coverImage) coverImage = safePhoto;
        paragraphs.push({
          id: `${idPrefix}-t${idx}-img${pi}`,
          text: ph.altText || '',
          imageUrl: safePhoto,
          imageCaption: ph.altText || undefined
        });
      });

      if (tw.quote?.text) {
        const qAuthor = tw.quote.author?.screen_name ? `@${tw.quote.author.screen_name}` : 'Quoted post';
        paragraphs.push({
          id: `${idPrefix}-t${idx}-q`,
          text: `${qAuthor}: “${tw.quote.text}”`,
          isQuote: true
        });
      }
    });
  }

  const firstText = paragraphs.find((p) => p.text.length > 0)?.text || 'Saved X Post';
  const title = article?.title?.trim() || (firstText.length > 78 ? `${firstText.slice(0, 75).trim()}…` : firstText);

  return {
    id: idPrefix,
    kind: 'article',
    platform: 'x',
    title,
    author: `${authorName} (${authorHandle})`,
    subtitle: chain.length > 1 ? `Unrolled Thread · ${chain.length} posts` : 'X Post',
    sourceUrl: rawUrl,
    coverImage,
    coverCandidates,
    hasOriginalCover: Boolean(coverImage),
    addedAt: Date.now(),
    lastOpenedAt: Date.now(),
    currentChapter: 0,
    currentPage: 0,
    totalPages: 1,
    progressPct: 0,
    chapters: [
      {
        id: `${idPrefix}-ch-0`,
        number: chain.length > 1 ? `Thread (${chain.length})` : 'X Post',
        title,
        readTime: estimateReadTime(paragraphs),
        paragraphs
      }
    ],
    chatHistory: []
  };
}

/**
 * Fetches a Hacker News item via the official free Algolia HN API (CORS-friendly!).
 * Captures BOTH the post/linked article AND the top community discussion tree.
 */
async function fetchHackerNewsDirect(rawUrl: string, idPrefix: string, workerUrl: string): Promise<PapyrusDocument> {
  const idMatch = rawUrl.match(/[?&]id=(\d+)/);
  if (!idMatch) throw new Error('Could not find Hacker News item ID (?id=...) in URL.');
  const hnId = idMatch[1];

  const res = await fetch(`https://hn.algolia.com/api/v1/items/${hnId}`, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Hacker News API error (${res.status})`);
  const item = await res.json();

  const title = item.title || `Hacker News #${hnId}`;
  const author = item.author ? `by ${item.author} · ${item.points ?? 0} pts` : 'Hacker News';

  // Flatten top comments cleanly
  const comments: CommentItem[] = [];
  const collectComments = (nodes: Array<Record<string, unknown>>, depth = 0) => {
    for (const node of nodes.slice(0, depth === 0 ? 18 : 3)) {
      const rawHtml = typeof node.text === 'string' ? node.text : '';
      if (rawHtml) {
        const tmp = new DOMParser().parseFromString(rawHtml, 'text/html');
        const clean = (tmp.body.textContent || '').replace(/\s+/g, ' ').trim();
        if (clean.length > 10) {
          comments.push({
            id: `hn-c-${node.id}`,
            author: String(node.author || 'anon'),
            points: depth > 0 ? '↳ reply' : undefined,
            text: clean,
            depth
          });
        }
      }
      if (Array.isArray(node.children) && depth < 1) {
        collectComments(node.children as Array<Record<string, unknown>>, depth + 1);
      }
    }
  };
  if (Array.isArray(item.children)) {
    collectComments(item.children);
  }

  let paragraphs: TextParagraph[] = [];
  let coverImage: string | undefined;

  if (typeof item.text === 'string' && item.text.trim()) {
    paragraphs = htmlToParagraphs(item.text, idPrefix);
  }

  let coverCandidates: string[] = [];
  // If HN links to an external essay and Worker URL is configured, fetch the essay too!
  if (typeof item.url === 'string' && item.url.startsWith('http')) {
    if (workerUrl.trim()) {
      try {
        const ext = await fetchViaWorker(item.url, workerUrl);
        if (ext.paragraphs.length > 0) paragraphs = ext.paragraphs;
        coverImage = ext.coverImage;
        coverCandidates = ext.coverCandidates || [];
      } catch {
        // Keep HN metadata + comments even if external site blocks extraction
      }
    }
    if (!coverImage) {
      coverImage = await fetchOgCoverFallback(item.url);
    }
  }

  if (paragraphs.length === 0) {
    paragraphs = [
      {
        id: `${idPrefix}-p-0`,
        text: item.url
          ? `Linked external essay: ${item.url}. Configure your free Cloudflare Worker in Settings to auto-extract external articles alongside HN discussions, or switch to the Top Comments tab right now.`
          : 'Switch to the Top Comments tab above to read the Hacker News discussion.'
      }
    ];
  }

  return {
    id: idPrefix,
    kind: 'article',
    platform: 'hn',
    title,
    author,
    subtitle: item.url ? new URL(item.url).hostname.replace(/^www\./, '') : 'Hacker News',
    coverCandidates,
    sourceUrl: rawUrl,
    coverImage,
    hasOriginalCover: Boolean(coverImage),
    addedAt: Date.now(),
    lastOpenedAt: Date.now(),
    currentChapter: 0,
    currentPage: 0,
    totalPages: 1,
    progressPct: 0,
    chapters: [
      {
        id: `${idPrefix}-ch-0`,
        number: 'Hacker News',
        title,
        readTime: estimateReadTime(paragraphs),
        paragraphs
      }
    ],
    comments,
    chatHistory: []
  };
}

/**
 * Fetches Reddit post + top comments directly via Reddit's public JSON endpoint (or via Worker if CORS blocked).
 */
async function fetchRedditDirect(rawUrl: string, idPrefix: string): Promise<PapyrusDocument> {
  const clean = rawUrl.split('?')[0].replace(/\/+$/, '');
  const jsonUrl = clean.endsWith('.json') ? clean : `${clean}.json?raw_json=1`;

  const res = await fetch(jsonUrl, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Reddit fetch failed (${res.status})`);
  const data = await res.json();

  const post = data?.[0]?.data?.children?.[0]?.data;
  if (!post) throw new Error('Could not read Reddit post JSON.');

  const title = post.title || 'Reddit Post';
  const subreddit = post.subreddit_name_prefixed || 'Reddit';
  const author = `${subreddit} · u/${post.author || 'unknown'}`;

  const coverCandidates = [
    post.preview?.images?.[0]?.source?.url,
    ...Object.values((post.media_metadata as Record<string, { s?: { u?: string; gif?: string } }>) || {}).map(
      (m) => m?.s?.u || m?.s?.gif
    ),
    /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(post.url) ? post.url : null,
    post.thumbnail
  ]
    .filter((u) => typeof u === 'string' && /^https?:/i.test(u))
    .map((u) => normalizeImageUrl(u, rawUrl))
    .filter((u): u is string => !!u);
  let coverImage: string | undefined = coverCandidates[0];
  if (!coverImage && typeof post.url === 'string' && post.url.startsWith('http') && !post.url.includes('reddit.com')) {
    coverImage = await fetchOgCoverFallback(post.url);
  }

  const paragraphs: TextParagraph[] = [];
  if (typeof post.selftext === 'string' && post.selftext.trim()) {
    post.selftext
      .split(/\n{2,}/)
      .map((s: string) => s.trim())
      .filter(Boolean)
      .forEach((s: string, idx: number) => {
        paragraphs.push({ id: `${idPrefix}-rd-${idx}`, text: s });
      });
  } else if (typeof post.url === 'string') {
    paragraphs.push({
      id: `${idPrefix}-rd-link`,
      text: `Shared link: ${post.url}`
    });
  }

  if (coverImage && paragraphs.length > 0) {
    paragraphs.unshift({
      id: `${idPrefix}-rd-cover`,
      text: '',
      imageUrl: coverImage
    });
  }

  const rawComments = data?.[1]?.data?.children || [];
  const comments: CommentItem[] = [];
  for (const child of rawComments.slice(0, 20)) {
    const c = child?.data;
    if (!c || !c.body || c.body === '[deleted]' || c.body === '[removed]') continue;
    comments.push({
      id: `rd-c-${c.id}`,
      author: `u/${c.author || 'anon'}`,
      points: typeof c.score === 'number' ? `${c.score} pts` : undefined,
      text: String(c.body).trim()
    });
  }

  return {
    id: idPrefix,
    kind: 'article',
    platform: 'reddit',
    coverCandidates,
    title,
    author,
    subtitle: `${post.score ?? 0} upvotes · ${post.num_comments ?? comments.length} comments`,
    sourceUrl: rawUrl,
    coverImage,
    hasOriginalCover: Boolean(coverImage),
    addedAt: Date.now(),
    lastOpenedAt: Date.now(),
    currentChapter: 0,
    currentPage: 0,
    totalPages: 1,
    progressPct: 0,
    chapters: [
      {
        id: `${idPrefix}-ch-0`,
        number: subreddit,
        title,
        readTime: estimateReadTime(paragraphs),
        paragraphs
      }
    ],
    comments,
    chatHistory: []
  };
}

interface WorkerExtractPayload {
  platform?: PlatformSource;
  title?: string;
  author?: string;
  subtitle?: string;
  coverImage?: string;
  coverCandidates?: string[];
  html?: string;
  paragraphs?: TextParagraph[];
  comments?: CommentItem[];
}

async function fetchViaWorker(
  rawUrl: string,
  workerUrl: string
): Promise<{
  title: string;
  author: string;
  subtitle?: string;
  coverImage?: string;
  coverCandidates?: string[];
  paragraphs: TextParagraph[];
  comments?: CommentItem[];
  platform?: PlatformSource;
}> {
  const endpoint = `${workerUrl.replace(/\/+$/, '')}/?url=${encodeURIComponent(rawUrl)}`;
  const res = await fetch(endpoint, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new Error(`Worker extraction failed (${res.status}): ${msg.slice(0, 120)}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as WorkerExtractPayload;
    const idPrefix = `wrk-${Date.now()}`;
    let paragraphs = data.paragraphs || [];
    const coverCandidates = imageUrls([
      data.coverImage,
      ...(Array.isArray(data.coverCandidates) ? data.coverCandidates : [])
    ], rawUrl);
    let title = data.title || rawUrl;
    let author = data.author || new URL(rawUrl).hostname.replace(/^www\./, '');

    if (data.html) {
      const dom = new DOMParser().parseFromString(data.html, 'text/html');
      coverCandidates.push(...extractImages(dom, rawUrl));
      const parsed = paragraphs.length ? undefined : new Readability(dom).parse();
      if (parsed?.title) title = parsed.title;
      if (parsed?.byline) author = parsed.byline;
      if (parsed?.content) {
        paragraphs = htmlToParagraphs(parsed.content, idPrefix);
      }
    }

    const coverImage = coverCandidates[0] || (await fetchOgCoverFallback(rawUrl));

    return {
      title,
      author,
      subtitle: data.subtitle,
      coverImage,
      coverCandidates,
      paragraphs,
      comments: data.comments,
      platform: data.platform
    };
  }

  // Raw HTML response from generic proxy
  const html = await res.text();
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const coverCandidates = extractImages(dom, rawUrl);
  const coverImage = coverCandidates[0] || (await fetchOgCoverFallback(rawUrl));
  const parsed = new Readability(dom).parse();
  const idPrefix = `web-${Date.now()}`;
  const paragraphs = parsed?.content ? htmlToParagraphs(parsed.content, idPrefix) : [];
  return {
    title: parsed?.title || dom.title || rawUrl,
    author: parsed?.byline || new URL(rawUrl).hostname.replace(/^www\./, ''),
    coverImage,
    coverCandidates,
    paragraphs
  };
}

/**
 * Main entry point: adapts any URL from X, Reddit, Hacker News, Medium, Substack, or Web
 * into a clean, offline-ready PapyrusDocument with original cover image + platform fallback.
 */
export async function importArticleFromUrl(rawUrl: string, workerUrl: string): Promise<PapyrusDocument> {
  const normalizedUrl = rawUrl.trim().startsWith('http') ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  const platform = detectPlatform(normalizedUrl);
  const idPrefix = `art-${platform}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // 1. If user deployed the free Cloudflare Worker, use it first for Medium/Substack/Web (and as fallback for X/Reddit)
  if (platform === 'x') {
    try {
      return await fetchXDirect(normalizedUrl, idPrefix);
    } catch (directErr) {
      if (workerUrl.trim()) {
        const w = await fetchViaWorker(normalizedUrl, workerUrl);
        return buildArticleDoc(idPrefix, 'x', normalizedUrl, w);
      }
      throw directErr;
    }
  }

  if (platform === 'hn') {
    return await fetchHackerNewsDirect(normalizedUrl, idPrefix, workerUrl);
  }

  if (platform === 'reddit') {
    try {
      return await fetchRedditDirect(normalizedUrl, idPrefix);
    } catch (directErr) {
      if (workerUrl.trim()) {
        const w = await fetchViaWorker(normalizedUrl, workerUrl);
        return buildArticleDoc(idPrefix, 'reddit', normalizedUrl, w);
      }
      throw new Error(
        `Reddit blocked direct browser fetch (${directErr instanceof Error ? directErr.message : 'CORS'}). Deploy the included free Cloudflare Worker in Settings for 100% reliable Reddit/Medium extraction.`
      );
    }
  }

  // Medium, Substack, or general Web article
  if (workerUrl.trim()) {
    const w = await fetchViaWorker(normalizedUrl, workerUrl);
    return buildArticleDoc(idPrefix, platform, normalizedUrl, w);
  }

  const web = await fetchWebArticle(normalizedUrl, idPrefix);
  if (!web.paragraphs.length) {
    throw new Error('No readable article body found. Try another link or add your Cloudflare Worker in Settings.');
  }
  return buildArticleDoc(idPrefix, platform, normalizedUrl, web);
}

/** A cover lookup may succeed even if the article body is no longer readable. */
export async function fetchArticleImages(source: string, workerUrl: string): Promise<string[]> {
  const platform = detectPlatform(source);
  if (!workerUrl.trim() && ['web', 'medium', 'substack'].includes(platform)) {
    return (await fetchWebArticle(source, 'cover')).coverCandidates;
  }
  const fresh = await importArticleFromUrl(source, workerUrl);
  return imageUrls([
    fresh.coverImage,
    ...(fresh.coverCandidates || []),
    ...fresh.chapters.flatMap((chapter) => chapter.paragraphs.map((p) => p.imageUrl))
  ], source);
}

async function fetchWebArticle(normalizedUrl: string, idPrefix: string) {
  const [reader, metadata] = await Promise.all([
    fetch(`https://r.jina.ai/${normalizedUrl}`, {
      headers: { Accept: 'application/json', 'X-With-Images-Summary': 'true' },
      signal: AbortSignal.timeout(15000)
    }).then(async (res) => res.ok ? (await res.json()).data : undefined).catch(() => undefined),
    fetchMetadata(normalizedUrl, true)
  ]);
  const contentText: string = typeof reader?.content === 'string' ? reader.content : '';
  const title: string = reader?.title || metadata?.title || new URL(normalizedUrl).hostname;
  const dom = metadata?.html ? new DOMParser().parseFromString(metadata.html, 'text/html') : null;

  const candidates: unknown[] = [metadata?.image, reader?.image];
  if (dom) candidates.push(...extractImages(dom, normalizedUrl));
  for (const [label, image] of Object.entries(reader?.images || {})) {
    if (!/\b(?:avatar|icon|logo|badge|profile|headshot)\b/i.test(label)) {
      candidates.push(/^https?:\/\//i.test(label) ? label : image);
    }
  }
  // The article's own pictures, in reading order, before the page's markup.
  for (const match of contentText.matchAll(/!\[([^\]]*)\]\(<?((?:[^\s()<>]|\([^()]*\))+)>?(?:\s+["'][^)]*["'])?\)/g)) {
    if (!/avatar|logo|icon|badge/i.test(match[1])) candidates.push(match[2]);
  }
  const coverCandidates = imageUrls(candidates, normalizedUrl);

  const paragraphs: TextParagraph[] = contentText
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 2 && !block.startsWith('!['))
    .slice(0, 260)
    .map((block, idx) => {
      const isHeading = /^#{1,4}\s+/.test(block);
      const isQuote = block.startsWith('>');
      const cleaned = block
        .replace(/^#{1,4}\s+/, '')
        .replace(/^>\s*/, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .trim();
      return { id: `${idPrefix}-j-${idx}`, text: cleaned, isHeading, isQuote };
    })
    .filter((p) => p.text.length > 1);

  if (!paragraphs.length && dom) {
    const parsed = new Readability(dom).parse();
    if (parsed?.content) paragraphs.push(...htmlToParagraphs(parsed.content, idPrefix));
  }

  return {
    title,
    author: new URL(normalizedUrl).hostname.replace(/^www\./, ''),
    coverImage: coverCandidates[0],
    coverCandidates,
    paragraphs
  };
}

function buildArticleDoc(
  id: string,
  platform: PlatformSource,
  sourceUrl: string,
  data: {
    title: string;
    author: string;
    subtitle?: string;
    coverImage?: string;
    coverCandidates?: string[];
    paragraphs: TextParagraph[];
    comments?: CommentItem[];
  }
): PapyrusDocument {
  return {
    id,
    kind: 'article',
    platform,
    title: data.title,
    author: data.author,
    subtitle: data.subtitle,
    sourceUrl,
    coverImage: data.coverImage,
    coverCandidates: data.coverCandidates,
    hasOriginalCover: Boolean(data.coverImage),
    addedAt: Date.now(),
    lastOpenedAt: Date.now(),
    currentChapter: 0,
    currentPage: 0,
    totalPages: 1,
    progressPct: 0,
    chapters: [
      {
        id: `${id}-ch-0`,
        number: platform.toUpperCase(),
        title: data.title,
        readTime: estimateReadTime(data.paragraphs),
        paragraphs: data.paragraphs
      }
    ],
    comments: data.comments,
    chatHistory: []
  };
}

/**
 * Allows pasting raw text / copied thread directly if a site is private or offline.
 */
export function createManualArticle(
  title: string,
  rawText: string,
  platform: PlatformSource = 'web',
  sourceUrl?: string
): PapyrusDocument {
  const id = `man-${platform}-${Date.now()}`;
  const paragraphs: TextParagraph[] = rawText
    .split(/\n{2,}/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text, idx) => ({ id: `${id}-p-${idx}`, text }));

  return buildArticleDoc(id, platform, sourceUrl || '', {
    title: title.trim() || paragraphs[0]?.text.slice(0, 68) || 'Saved Note',
    author: sourceUrl ? new URL(sourceUrl).hostname.replace(/^www\./, '') : 'Saved Clip',
    paragraphs
  });
}
