import { imageUrls, normalizeImageUrl } from './articleImages';
import type { TextParagraph } from './types';

export function parseXStatus(url: string) {
  // i/web/status and i/status are share links without a username. Article IDs
  // belong to a different namespace and must never be used as post IDs.
  const match = new URL(url).pathname.match(/^\/(?:(i\/web|[\w]+)\/)?status(?:es)?\/(\d+)(?:\/|$)/i);
  if (!match) return undefined;
  return { user: match[1] && !/^i(?:\/web)?$/i.test(match[1]) ? match[1] : 'i', id: match[2] };
}

interface Media {
  id?: string;
  media_id?: string;
  media_key?: string;
  type?: string;
  url?: string;
  altText?: string;
  thumbnail_url?: string;
  media_info?: {
    original_img_url?: string;
    media_url_https?: string;
    media_url?: string;
    preview_image_url?: string;
    url?: string;
  };
}

interface Entity {
  type?: string;
  data?: { mediaItems?: { mediaId?: string; altText?: string }[] };
}
interface Post {
  id?: string;
  text?: string;
  author?: { name?: string; screen_name?: string };
  replying_to?: string;
  replying_to_status?: string;
  card?: { image?: string | { url?: string }; url?: string };
  media?: { photos?: Media[]; videos?: Media[]; all?: Media[]; external?: Media };
  media_entities?: Media[] | Record<string, Media>;
  article?: {
    title?: string;
    image?: string;
    cover_media?: Media;
    media_entities?: Media[] | Record<string, Media>;
    content?: {
      blocks?: { text?: string; type?: string; entityRanges?: { key: number }[] }[];
      entityMap?: { key: string; value: Entity }[] | Record<string, Entity>;
    };
  };
  quote?: Post;
}

interface FxResponse { tweet?: Post; status?: Post; thread?: Post[] }
interface VxResponse {
  tweetID?: string;
  user_name?: string;
  user_screen_name?: string;
  text?: string;
  article?: Post['article'];
  media_extended?: Media[];
  mediaURLs?: string[];
  qrt?: VxResponse;
}

async function request<T>(url: string, ms: number): Promise<T | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return res.ok ? await res.json() : undefined;
  } catch {
    // Network errors, CORS, malformed JSON and a timeout all allow another route.
    return undefined;
  }
}

function fromVx(data: VxResponse): Post {
  const all = data.media_extended?.length
    ? data.media_extended
    : data.mediaURLs?.map((url) => ({ url, type: 'photo' }));
  return {
    id: data.tweetID, text: data.text, article: data.article,
    author: { name: data.user_name, screen_name: data.user_screen_name },
    media: { all }, quote: data.qrt ? fromVx(data.qrt) : undefined
  };
}

function mediaUrls(media?: Media) {
  const info = media?.media_info;
  return [info?.original_img_url, info?.media_url_https, info?.media_url, info?.preview_image_url,
    media?.thumbnail_url, info?.url, media?.url];
}

function pictures(post: Post) {
  const article = post.article;
  return [
    ...mediaUrls(article?.cover_media), article?.image,
    ...Object.values(article?.media_entities ?? {}).flatMap(mediaUrls),
    ...(post.media?.photos ?? []).map((m) => m.url),
    ...(post.media?.videos ?? []).map((m) => m.thumbnail_url),
    post.card?.image, post.media?.external?.thumbnail_url,
    ...(post.media?.all ?? []).flatMap((m) => [m.thumbnail_url, /^(photo|image)$/i.test(m.type || '') ? m.url : undefined]),
    ...Object.values(post.media_entities ?? {}).flatMap(mediaUrls)
  ];
}

function articleBlocks(post: Post, prefix: string): TextParagraph[] {
  const article = post.article;
  const content = article?.content;
  if (!content?.blocks?.length) return [];
  // Draft.js keys are sparse and the API returns them out of order. A MEDIA
  // block contains whitespace and points to the actual image by media ID.
  const entities = new Map<string, Entity>();
  const map = content.entityMap;
  if (Array.isArray(map)) {
    for (const entry of map) entities.set(String(entry.key), entry.value);
  } else {
    for (const [key, value] of Object.entries(map || {})) entities.set(key, value);
  }
  const media = new Map<string, Media>();
  for (const collection of [post.media_entities, article?.media_entities]) {
    for (const [key, item] of Object.entries(collection ?? {})) {
      for (const id of [item.media_id, item.media_key, item.id, key]) if (id) media.set(String(id), item);
    }
  }
  const out: TextParagraph[] = [];
  for (const [index, block] of content.blocks.entries()) {
    const id = prefix + '-art-' + index;
    const text = block.text?.trim();
    if (text) out.push({ id, text, isHeading: block.type?.startsWith('header'), isQuote: block.type === 'blockquote' });
    for (const range of block.entityRanges ?? []) {
      const entity = entities.get(String(range.key));
      for (const ref of entity?.data?.mediaItems ?? []) {
        const item = media.get(String(ref.mediaId));
        const imageUrl = mediaUrls(item).map((url) => normalizeImageUrl(url)).find(Boolean);
        if (imageUrl) out.push({ id: id + '-img-' + out.length, text: '', imageUrl, imageCaption: ref.altText || item?.altText });
      }
    }
  }
  return out;
}

const articlePointer = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/article\/\d+\S*$/i;

function postBlocks(post: Post, prefix: string): TextParagraph[] {
  if (post.article || articlePointer.test(post.text?.trim() || '')) return articleBlocks(post, prefix);
  const out: TextParagraph[] = (post.text || '').split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)
    .map((text, i) => ({ id: prefix + '-' + i, text }));
  const photos = post.media?.photos?.length ? post.media.photos : (post.media?.all || [])
    .filter((item) => /^(?:photo|image)$/i.test(item.type || ''));
  for (const [index, photo] of photos.entries()) {
    const imageUrl = normalizeImageUrl(photo.url);
    if (imageUrl) out.push({ id: prefix + '-img-' + index, text: photo.altText || '', imageUrl, imageCaption: photo.altText || undefined });
  }
  if (post.quote?.text) {
    const name = post.quote.author?.screen_name;
    out.push({ id: prefix + '-quote', text: (name ? '@' + name : 'Quoted post') + ': “' + post.quote.text + '”', isQuote: true });
  }
  // A video-only post still has a useful poster frame.
  if (!out.length) {
    const imageUrl = pictures(post).map((url) => normalizeImageUrl(url)).find(Boolean);
    if (imageUrl) out.push({ id: prefix + '-poster', text: '', imageUrl });
  }
  return out;
}

const api = 'https://api.fxtwitter.com';

async function selfThread(head: Post, id: string, initial: Post[] = []) {
  const chain = [head];
  const author = head.author?.screen_name?.toLowerCase();
  if (!author || !head.replying_to_status || head.replying_to?.toLowerCase() !== author) return chain;
  const seen = new Set([id]);
  // Fetch ancestors in one call when available. Limit the entire parent walk
  // when a thread is incomplete, keeping the shared post even on timeout.
  const deadline = Date.now() + 5500;
  const batch = initial.length > 1 ? initial : (await request<FxResponse>(api + '/2/thread/' + id, 3500))?.thread;
  const posts = new Map((batch || []).map((post) => [post.id, post]));
  while (chain.length < 21) {
    const cursor = chain[0];
    const parentId = cursor.replying_to_status;
    if (!parentId || !/^\d+$/.test(parentId) || seen.has(parentId) || cursor.replying_to?.toLowerCase() !== author) break;
    seen.add(parentId);
    let parent = posts.get(parentId);
    if (!parent) {
      const remaining = deadline - Date.now();
      if (remaining < 100) break;
      const result = await request<FxResponse>(api + '/status/' + parentId, Math.min(remaining, 2500));
      parent = result?.tweet || result?.status;
    }
    if (!parent || (parent.id && parent.id !== parentId) || parent.author?.screen_name?.toLowerCase() !== author) break;
    chain.unshift(parent);
  }
  return chain;
}

export async function fetchXPost(url: string, prefix: string) {
  const info = parseXStatus(url);
  if (!info) return undefined;
  const path = '/' + info.user + '/status/' + info.id;
  const response = await request<FxResponse>(api + path, 9500);
  let head = response?.tweet || response?.status;
  if (head?.id && head.id !== info.id) head = undefined;
  let blocks = head ? postBlocks(head, prefix) : [];
  if (!blocks.length) {
    // An empty response, an article preview or a bare article URL can still
    // have a full body in the other API. Never save the preview as the post.
    const full = request<FxResponse>(api + '/2/status/' + info.id, 6500).then((data) => data?.status);
    const backup = request<VxResponse>('https://api.vxtwitter.com' + path, 5000)
      .then((data) => data?.tweetID === info.id ? fromVx(data) : undefined);
    const valid = async (request: Promise<Post | undefined>) => {
      const post = await request;
      if (!post || (post.id && post.id !== info.id)) throw new Error('Missing post');
      const paragraphs = postBlocks(post, prefix);
      if (!paragraphs.length) throw new Error('Missing post body');
      return { post, paragraphs };
    };
    const result = await Promise.any([valid(full), valid(backup)]).catch(() => undefined);
    if (result) {
      head = result.post;
      blocks = result.paragraphs;
    } else {
      head = head || await backup;
    }
  }
  if (!head) return undefined;
  const chain = blocks.length ? await selfThread(head, info.id, response?.thread) : [head];
  const paragraphs = chain.slice(0, -1).flatMap((post, index) => postBlocks(post, prefix + '-t' + index));
  paragraphs.push(...blocks);
  const coverCandidates = imageUrls([
    ...mediaUrls(head.article?.cover_media), head.article?.image,
    ...chain.flatMap(pictures), ...chain.flatMap((post) => post.quote ? pictures(post.quote) : [])
  ], url);
  const handle = head.author?.screen_name || (info.user !== 'i' ? info.user : '');
  const author = [head.author?.name, handle && '(@' + handle + ')'].filter(Boolean).join(' ') || 'X';
  const first = paragraphs.find((p) => p.text)?.text || 'Saved X Post';
  const title = head.article?.title?.trim() || (first.length > 78 ? first.slice(0, 75).trim() + '…' : first);
  const link = [head.card?.url, head.media?.external?.url, ...(head.text?.match(/https?:\/\/[^\s<>]+/gi) || [])]
    .find((value) => value && /^https?:\/\//i.test(value) && !/(?:^https?:\/\/)(?:[\w-]+\.)*(?:x\.com|twitter\.com|twimg\.com)\//i.test(value));
  return {
    title, author, paragraphs, coverCandidates, link,
    subtitle: head.article ? 'X Article' : chain.length > 1 ? 'Unrolled Thread · ' + chain.length + ' posts' : 'X Post'
  };
}
