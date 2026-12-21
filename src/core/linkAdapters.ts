import { Readability } from '@mozilla/readability';
import { imageUrls, normalizeImageUrl } from './articleImages';
import { fetchXPost, parseXStatus } from './xPosts';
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

function htmlToParagraphs(html: string, idPrefix: string, baseUrl?: string): TextParagraph[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const out: TextParagraph[] = [];
  let idx = 0;

  doc.body.querySelectorAll('h1, h2, h3, h4, p, blockquote, li, pre, img').forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'img') {
      const src = lazyImageSrc(el, baseUrl);
      if (src) {
        const alt = el.getAttribute('alt')?.trim() || '';
        // A <figure> usually carries the real caption outside the alt attribute.
        const caption =
          el.closest('figure')?.querySelector('figcaption')?.textContent?.replace(/\s+/g, ' ').trim() || alt;
        out.push({
          id: `${idPrefix}-img-${idx++}`,
          text: alt,
          imageUrl: src,
          imageCaption: caption || undefined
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

/** A lazy-loaded picture, resolved against the page it came from and preferred at its largest source. */
function lazyImageSrc(el: Element, baseUrl?: string): string | undefined {
  const sources = [...(el.closest('picture')?.querySelectorAll('source') || []), el];
  const urls = [
    ...sources.flatMap((source) => ['data-srcset', 'srcset'].map((attr) => firstSrcsetUrl(source.getAttribute(attr)))),
    ...['data-src', 'data-lazy-src', 'data-original', 'src'].map((attr) => el.getAttribute(attr))
  ];
  return urls.map((value) => normalizeImageUrl(value, baseUrl)).find(Boolean);
}

let metadataRetryAt = 0;

/** A fetch with its own deadline. Timeouts read as a plain sentence, not "fetch is aborted". */
async function timedFetch(url: string, init: RequestInit, ms: number, label: string) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'TimeoutError' || name === 'AbortError' || /abort/i.test(String(err))) {
      throw new Error(`${label} took longer than ${Math.round(ms / 1000)} seconds. Check your connection and try again.`);
    }
    throw err;
  }
}

// Include the body for sites that publish without an article or main element.
async function fetchMetadata(targetUrl: string, includeArticle = false) {
  if (Date.now() < metadataRetryAt) return undefined;
  try {
    const article = includeArticle ? '&data.article.selector=body&data.article.attr=html' : '';
    const res = await timedFetch(
      `https://api.microlink.io/?url=${encodeURIComponent(targetUrl)}&audio=false&video=false&iframe=false${article}`,
      {},
      includeArticle ? 8500 : 3500,
      'The page metadata service'
    );
    if (res.status === 429) {
      // Stop a batch of background repairs from repeatedly hitting a rate limit.
      const retryAfter = res.headers.get('retry-after');
      metadataRetryAt = retryAfter && !Number.isFinite(Number(retryAfter))
        ? Date.parse(retryAfter) || Date.now() + 60000
        : Date.now() + (Number(retryAfter) || 60) * 1000;
    }
    if (!res.ok) return undefined;
    const { data, statusCode } = await res.json();
    if (!data || statusCode >= 400) return undefined;
    const resolvedUrl = typeof data.url === 'string' && normalizeArticleUrl(data.url) || targetUrl;
    const img = data?.image;
    return {
      resolvedUrl,
      title: typeof data.title === 'string' ? data.title : undefined,
      author: typeof data.author === 'string' ? data.author : undefined,
      html: typeof data?.article === 'string' ? data.article : undefined,
      coverImage: img?.width < 100 || img?.height < 80 ? undefined : normalizeImageUrl(img, resolvedUrl)
    };
  } catch {
    return undefined;
  }
}

async function fetchOgCoverFallback(targetUrl: string) {
  return (await fetchMetadata(targetUrl))?.coverImage;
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

/**
 * The article's own lead picture: the largest picture inside article/main. A site-wide
 * share banner is not the story, so a declared body picture always wins over it.
 */
function leadImage(doc: Document, pageUrl: string): string | undefined {
  const scope = doc.querySelector('article') || doc.querySelector('main, [role="main"]') || doc.body;
  if (!scope) return undefined;
  let best: { url: string; area: number } | undefined;
  for (const img of scope.querySelectorAll('img')) {
    if (img.closest('nav, aside, footer') || /avatar|profile|logo|badge|emoji|icon|mugshot|headshot|byline/i.test([img.className, img.getAttribute('alt')].join(' '))) continue;
    const w = Number(img.getAttribute('width') || '0');
    const h = Number(img.getAttribute('height') || '0');
    if ((w > 0 && w < 160) || (h > 0 && h < 100)) continue;
    const src = lazyImageSrc(img, pageUrl);
    if (!src) continue;
    // Declared pixels rank first; a picture with no declared size still counts as a lead.
    const area = (w || 0) * (h || 0);
    if (!best || area > best.area) best = { url: src, area };
  }
  return best?.url;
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

export function normalizeArticleUrl(input: string): string | undefined {
  const raw = input.trim();
  if (!raw || /\s/.test(raw) || (/^[a-z][a-z\d+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw))) return;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    if (url.username || url.password || !url.hostname.includes('.')) return;
    return url.href;
  } catch {
    return;
  }
}

class ImportError extends Error {}

export function linkImportMessage(error: unknown): string {
  if (error instanceof ImportError) return error.message;
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return 'There isn’t enough space to save this article. Free up some storage and try again.';
  }
  return 'Papyrus couldn’t save this link. Try again or use Paste Text.';
}

/** A successful response can contain a sign-in page or an upstream error. */
function readablePage(title: string, paragraphs: TextParagraph[], platform: PlatformSource) {
  const text = paragraphs.filter((p) => !p.imageUrl && !p.isHeading).map((p) => p.text).join(' ').trim();
  if (!text || /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/article\/\d+\S*$/i.test(text)) return false;
  const errorPage = /^(?:just a moment\.{2,}|access denied|page not found|403 forbidden|404 not found|attention required!|security verification|sign in to continue|bad gateway|service unavailable)(?:$|[\s.|:-])/i;
  if (errorPage.test(title.trim()) || (text.length < 500 && errorPage.test(text))) return false;
  const challenge = /verify (?:that )?you are (?:a )?human|enable javascript and cookies to continue|checking your browser|you['’]ve been blocked by network security/i;
  const serviceError = /^(?:error (?:40[134]|429|5\d\d)\b|upstream (?:connect )?error|authenticationrequirederror|securitycompromiseerror|too many requests\b)/i;
  if (text.length < 3000 && (challenge.test(text) || serviceError.test(text))) return false;
  if (platform === 'x') {
    if (/^(?:X - The Everything App|Log in to X|Sign in to X|X \/ Log in|X \/ Error)\b/i.test(title)) return false;
    if (/javascript is (?:not available|disabled)|see what['’]s happening.{0,120}continue with|something went wrong.{0,80}try again/i.test(text)) return false;
    if (text.length < 1000 && /don['’]t miss what['’]s happening|this (?:post|account) (?:is unavailable|doesn['’]t exist|is protected)|^(?:log in sign up|log in to x|sign in to x)\b/i.test(text)) return false;
  }
  return true;
}

/**
 * Fetches a Hacker News item via the official free Algolia HN API (CORS-friendly!).
 * Captures BOTH the post/linked article AND the top community discussion tree.
 */
async function fetchHackerNewsDirect(rawUrl: string, idPrefix: string, workerUrl: string): Promise<PapyrusDocument> {
  const idMatch = rawUrl.match(/[?&]id=(\d+)/);
  if (!idMatch) throw new Error('Could not find Hacker News item ID (?id=...) in URL.');
  const hnId = idMatch[1];

  const res = await timedFetch(
    `https://hn.algolia.com/api/v1/items/${hnId}`,
    {},
    12000,
    'The Hacker News service'
  );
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
    // Algolia uses the first paragraph as a bare text node.
    paragraphs = htmlToParagraphs('<p>' + item.text + '</p>', idPrefix, rawUrl);
  }

  let coverCandidates: string[] = [];
  let coverLead: string | undefined;
  const linkedUrl = typeof item.url === 'string' ? normalizeArticleUrl(item.url) : undefined;
  if (linkedUrl) {
    const worker = workerUrl ? await fetchViaWorker(linkedUrl, workerUrl).catch(() => undefined) : undefined;
    const article = worker && readablePage(worker.title, worker.paragraphs, detectPlatform(linkedUrl))
      ? worker
      : await fetchWebArticle(linkedUrl, idPrefix).catch(() => undefined);
    if (article?.paragraphs.length) paragraphs = article.paragraphs;
    coverLead = article?.coverLead;
    coverCandidates = imageUrls([coverLead, ...(article?.coverCandidates || []), worker?.coverImage], linkedUrl);
    coverImage = coverCandidates[0];
  }

  if (!paragraphs.length) {
    if (!comments.length) throw new Error('No Hacker News discussion available');
    paragraphs = [{ id: idPrefix + '-discussion', text: linkedUrl
      ? 'The linked article was unavailable. Open Top Comments to read the discussion.'
      : 'Open Top Comments to read the discussion.' }];
  }

  return {
    id: idPrefix,
    kind: 'article',
    platform: 'hn',
    title,
    author,
    subtitle: linkedUrl ? new URL(linkedUrl).hostname.replace(/^www\./, '') : 'Hacker News',
    coverLead,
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
  const parsed = new URL(rawUrl);
  const path = parsed.pathname.replace(/\/+$/, '').replace(/\.json$/, '');
  const clean = parsed.hostname === 'redd.it' && /^\/\w+$/.test(path)
    ? 'https://www.reddit.com/comments' + path
    : parsed.origin + path;
  const jsonUrl = clean + '.json?raw_json=1';

  const res = await timedFetch(jsonUrl, { headers: { Accept: 'application/json' } }, 12000, 'The Reddit service');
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

  if (coverImage) {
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
  /** The URL after redirects, so relative picture paths resolve against the real page. */
  resolvedUrl?: string;
  html?: string;
  paragraphs?: TextParagraph[];
  comments?: CommentItem[];
}

function parsePage(data: WorkerExtractPayload, rawUrl: string, id: string) {
  let pageUrl = data.resolvedUrl && normalizeArticleUrl(data.resolvedUrl) || rawUrl;
  let title = data.title || rawUrl;
  let author = data.author || new URL(pageUrl).hostname.replace(/^www\./, '');
  let paragraphs: TextParagraph[] = Array.isArray(data.paragraphs) ? data.paragraphs
    .filter((p) => typeof p?.text === 'string')
    .map((p) => ({ ...p, imageUrl: normalizeImageUrl(p.imageUrl, pageUrl) })) : [];
  const candidates: unknown[] = [data.coverImage, ...(Array.isArray(data.coverCandidates) ? data.coverCandidates : [])];
  let coverLead = leadImageParagraph(paragraphs, pageUrl);

  if (data.html) {
    const dom = new DOMParser().parseFromString(data.html, 'text/html');
    // Readability alters the DOM and makes paths absolute. Give it the article's
    // base before parsing or relative images can point at the app or proxy.
    const base = dom.querySelector('base[href]') || dom.createElement('base');
    try {
      const href = new URL(base.getAttribute('href') || '', pageUrl);
      if (/^https?:$/.test(href.protocol)) pageUrl = href.href;
    } catch { /* Ignore a malformed <base>. */ }
    base.setAttribute('href', pageUrl);
    dom.head.prepend(base);
    candidates.push(...extractImages(dom, pageUrl));
    coverLead ||= leadImage(dom, pageUrl);
    if (!paragraphs.length) {
      const parsed = new Readability(dom).parse();
      title = parsed?.title || dom.title || title;
      author = parsed?.byline || author;
      if (parsed?.content) paragraphs = htmlToParagraphs(parsed.content, id, pageUrl);
      coverLead ||= leadImageParagraph(paragraphs, pageUrl);
    }
  }

  const coverCandidates = imageUrls([coverLead, ...candidates], pageUrl);
  return {
    title, author, paragraphs, coverLead, coverCandidates,
    coverImage: coverCandidates.at(0), subtitle: data.subtitle, comments: data.comments, platform: data.platform
  };
}

async function fetchViaWorker(rawUrl: string, workerUrl: string) {
  const endpoint = workerUrl.replace(/\/+$/, '') + '/?url=' + encodeURIComponent(rawUrl);
  const res = await timedFetch(endpoint, {}, 9000, 'Your Worker');
  if (!res.ok) throw new Error('Worker unavailable');
  const data: WorkerExtractPayload = res.headers.get('content-type')?.includes('application/json')
    ? await res.json()
    : { html: await res.text() };
  const result = parsePage(data, rawUrl, 'wrk-' + Date.now());
  if (!result.coverImage && readablePage(result.title, result.paragraphs, detectPlatform(rawUrl))) {
    result.coverImage = await fetchOgCoverFallback(rawUrl);
  }
  return result;
}

async function fetchPublicPage(url: string, id: string) {
  try {
    const target = new URL(url);
    if (/^[a-z-]+(?:\.m)?\.wikipedia\.org$/i.test(target.hostname) && target.pathname.startsWith('/wiki/')) {
      const page = decodeURIComponent(target.pathname.slice(6));
      const api = new URL('/w/api.php', target.origin);
      api.search = new URLSearchParams({ origin: '*', action: 'parse', page, format: 'json', prop: 'text', redirects: '1' }).toString();
      const response = await timedFetch(api.href, { credentials: 'omit' }, 6500, 'Wikipedia');
      const { parse } = await response.json();
      if (parse?.text?.['*']) return parsePage({ title: parse.title, html: parse.text['*'] }, url, id);
    }
    const res = await timedFetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }, 5500, 'The publisher');
    if (!res.ok || !/html|xhtml/i.test(res.headers.get('content-type') || '')) return;
    return parsePage({ html: await res.text(), resolvedUrl: res.url }, url, id);
  } catch {
    // Publishers may not allow direct cross-origin reads.
    return;
  }
}

/** The first picture inside the article body, in reading order. */
function leadImageParagraph(paragraphs: TextParagraph[], pageUrl: string): string | undefined {
  for (const p of paragraphs) {
    if (!p.imageUrl) continue;
    const url = normalizeImageUrl(p.imageUrl, pageUrl);
    if (url) return url;
  }
  return undefined;
}

// Keep candidates from routes without text. A later route can supply the
// article body and Find cover can use a picture on its own.
async function extractArticle(url: string, workerUrl: string, id: string, platform: PlatformSource) {
  const images: string[] = [];
  if (platform === 'x') {
    const post = await fetchXPost(url, id).catch(() => undefined);
    if (post) {
      images.push(...post.coverCandidates);
      if (post.paragraphs.length) {
        if (!images.length && post.link) {
          const image = await fetchOgCoverFallback(post.link);
          if (image) images.push(image);
        }
        return buildArticleDoc(id, platform, url, {
          ...post, coverCandidates: images, coverLead: images[0], coverImage: images[0]
        });
      }
    }
  } else if (platform === 'hn' || platform === 'reddit') {
    try {
      const doc = platform === 'hn' ? await fetchHackerNewsDirect(url, id, workerUrl) : await fetchRedditDirect(url, id);
      if (doc.chapters[0].paragraphs.length) return doc;
      images.push(...(doc.coverCandidates || []));
    } catch {
      // A blocked JSON endpoint may still have an accessible public page.
    }
  }

  if (workerUrl) {
    const worker = await fetchViaWorker(url, workerUrl).catch(() => undefined);
    if (worker) {
      if (readablePage(worker.title, worker.paragraphs, platform) ||
        (worker.platform === 'reddit' && worker.paragraphs.some((p) => p.imageUrl))) {
        const candidates = imageUrls([...images, worker.coverImage, ...(worker.coverCandidates || [])], url);
        return buildArticleDoc(id, platform, url, {
          ...worker, coverImage: candidates[0], coverLead: images[0] || worker.coverLead, coverCandidates: candidates
        });
      }
      images.push(...(worker.coverCandidates || []));
    }
  }

  const web = await fetchWebArticle(url, id);
  const lead = (platform === 'x' && images[0]) || web.coverLead;
  const candidates = imageUrls([lead, ...images, ...web.coverCandidates], url);
  return buildArticleDoc(id, platform, url, {
    ...web, coverImage: candidates[0], coverLead: lead, coverCandidates: candidates
  });
}

export async function importArticleFromUrl(rawUrl: string, workerUrl: string): Promise<PapyrusDocument> {
  const url = normalizeArticleUrl(rawUrl);
  if (!url) throw new ImportError('Paste a valid web link, such as https://example.com/story.');
  if (!navigator.onLine) throw new ImportError('You’re offline. Reconnect and try the link again, or use Paste Text.');
  const platform = detectPlatform(url);
  const id = 'art-' + platform + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const doc = await extractArticle(url, workerUrl.trim(), id, platform).catch(() => undefined);
  if (doc?.chapters[0].paragraphs.length) return doc;
  if (platform === 'x') {
    if (!parseXStatus(url)) {
      throw new ImportError('Copy the link to the public X post that shared this article (x.com/name/status/…), or use Paste Text.');
    }
    throw new ImportError('Papyrus couldn’t read this X post. Check that it’s public, then try again or use Paste Text.');
  }
  throw new ImportError('No readable article was available. Check the link and try again, or use Paste Text if the site requires sign-in.');
}

export async function fetchArticleImages(source: string, workerUrl: string): Promise<string[]> {
  const url = normalizeArticleUrl(source);
  if (!url) return [];
  const fresh = await extractArticle(url, workerUrl.trim(), 'cover-' + Date.now(), detectPlatform(url));
  return imageUrls([
    fresh.coverLead, fresh.coverImage, ...(fresh.coverCandidates || []),
    ...fresh.chapters.flatMap((chapter) => chapter.paragraphs.map((p) => p.imageUrl))
  ], url);
}

interface ReaderPayload {
  title?: string;
  content: string;
  finalUrl?: string;
  images?: Record<string, string>;
  image?: string;
  metadata?: Record<string, unknown>;
}

const MD_IMAGE = /!\[([^\]]*)\]\(\s*<?((?:[^\s()<>]|\([^()]*\))+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
const MD_LINK = /\[([^\]]+)\]\(\s*<?[^)\s]+>?(?:\s+["'][^"']*["'])?\s*\)/g;

function decodeEntities(text: string) {
  const area = document.createElement('textarea');
  area.innerHTML = text;
  return area.value;
}

async function fetchReaderPayload(targetUrl: string): Promise<ReaderPayload | undefined> {
  for (const summary of [true, false]) {
    try {
      const res = await timedFetch(
        'https://r.jina.ai/' + targetUrl,
        { headers: summary ? { Accept: 'application/json', 'X-With-Images-Summary': 'true' } : { Accept: 'text/plain' } },
        summary ? 9500 : 4500, 'The article service'
      );
      if (!res.ok) {
        if ([400, 406, 415].includes(res.status)) continue;
        return;
      }
      const raw = (await res.text()).trim();
      if (!raw || raw.startsWith('<')) continue;
      if (raw.startsWith('{')) {
        const json = JSON.parse(raw);
        if (json.code >= 400) return;
        const payload = json.data || json;
        if (typeof payload.content === 'string' && payload.content.trim()) return payload;
        continue;
      }
      if (/^(?:Title|URL Source|Markdown Content):/im.test(raw) || raw.length >= 120) {
        return { title: raw.match(/^Title:[ \t]*(.+)$/m)?.[1]?.trim(), content: raw };
      }
    } catch (error) {
      // A browser can reject the custom-header preflight but allow a simple GET.
      if (!(error instanceof TypeError || error instanceof SyntaxError)) return;
    }
  }
}

/** Turn the reader's Markdown into reading blocks, keeping pictures in reading order. */
function markdownBlocks(markdown: string, idPrefix: string, pageUrl: string): TextParagraph[] {
  const out: TextParagraph[] = [];
  let idx = 0;
  const body = markdown
    .replace(/^(?:Title|URL Source|Published Time|Markdown Content):[^\n]*\n?/gim, '')
    // A picture wrapped in a link is still the article's picture; keep it as a plain image.
    .replace(/\[(!\[[^\]]*\]\([^)]+\))\]\([^)]+\)/g, '$1');
  for (const raw of body.split(/\n{2,}/)) {
    const block = raw.trim();
    if (!block) continue;
    const images = [...block.matchAll(MD_IMAGE)]
      .map((match) => ({ src: normalizeImageUrl(match[2], pageUrl), alt: decodeEntities(match[1]).trim() }))
      .filter((image): image is { src: string; alt: string } => !!image.src);
    for (const image of images) {
      out.push({ id: `${idPrefix}-img-${idx++}`, text: '', imageUrl: image.src, imageCaption: image.alt || undefined });
    }
    const text = decodeEntities(
      block
        .replace(MD_IMAGE, '')
        .replace(MD_LINK, '$1')
        .replace(/^\s*#{1,6}\s+/gm, '')
        .replace(/^\s*>\s?/gm, '')
        .replace(/(\*\*|__)(.*?)\1/g, '$2')
        .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length < 2) continue;
    out.push({
      id: `${idPrefix}-j-${idx++}`,
      text,
      isHeading: /^#{1,4}\s+/.test(raw),
      isQuote: raw.startsWith('>')
    });
    // One very long page should not create a document too large to read or save.
    if (out.length >= 400) break;
  }
  return out;
}

async function fetchWebArticle(url: string, id: string) {
  const platform = detectPlatform(url);
  const readerRequest = fetchReaderPayload(url);
  const metadataRequest = fetchMetadata(url, true);
  const reader = await readerRequest;
  const pageUrl = reader?.finalUrl && normalizeArticleUrl(reader.finalUrl) || url;
  let title = reader?.title || '';
  let paragraphs = reader?.content ? markdownBlocks(reader.content, id, pageUrl) : [];
  if (!readablePage(title, paragraphs, platform) ||
      (platform === 'x' && /^\/i\/(?:jf\/onboarding|flow\/login)/.test(new URL(pageUrl).pathname))) {
    paragraphs = [];
  }
  const bodyImages = imageUrls(paragraphs.map((p) => p.imageUrl), pageUrl);
  // A complete result needn't wait for an unrelated metadata timeout.
  const metadata = paragraphs.length && bodyImages.length
    ? await Promise.race([metadataRequest, new Promise<undefined>((resolve) => setTimeout(resolve, 600))])
    : await metadataRequest;
  let page;
  if (metadata) {
    try {
      page = parsePage(metadata, url, id);
    } catch {
      // Malformed optional HTML should not discard a successful reader response.
      page = parsePage({ ...metadata, html: undefined }, url, id);
    }
  }
  const candidates: unknown[] = [];
  if (paragraphs.length) {
    for (const [label, image] of Object.entries(reader?.images || {})) {
      if (!/\b(?:avatar|icon|logo|badge|profile|headshot)\b/i.test(label)) {
        candidates.push(/^https?:\/\//i.test(label) ? label : image);
      }
    }
    const meta = reader?.metadata;
    candidates.push(reader?.image, meta?.['og:image:secure_url'], meta?.['og:image'], meta?.['twitter:image']);
  }
  let author = new URL(pageUrl).hostname.replace(/^www\./, '');
  let coverLead = bodyImages[0] || page?.coverLead;
  if (!paragraphs.length && page && readablePage(page.title, page.paragraphs, platform)) {
    ({ paragraphs, title, author } = page);
  }
  let coverCandidates = imageUrls([coverLead, ...candidates, ...(page?.coverCandidates || []), ...bodyImages], pageUrl);
  if (!paragraphs.length && platform !== 'x' && platform !== 'reddit' && url.startsWith('https://')) {
    const direct = await fetchPublicPage(url, id);
    if (direct) {
      if (!paragraphs.length && readablePage(direct.title, direct.paragraphs, platform)) {
        ({ paragraphs, title, author } = direct);
      }
      coverLead ||= direct.coverLead;
      coverCandidates = imageUrls([coverLead, ...coverCandidates, ...direct.coverCandidates], url);
    }
  }
  return { title: title || metadata?.title || author, author, coverLead, coverCandidates, paragraphs };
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
    coverLead?: string;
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
    coverLead: data.coverLead,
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
