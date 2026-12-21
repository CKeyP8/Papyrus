import { sanitizeCoverUrl } from '../platform/cover';

const TINY_IMAGE_PATTERN =
  /(?:resize:fill:(?:16|24|32|36|40|48):|\/w_(?:16|24|32|36|40|48),|[?&](?:w|width|s)=(?:16|24|32|36|40|48)(?:&|$))/i;

/**
 * Wikimedia serves a sized copy under thumb/; the full picture is the same path
 * without the trailing size. Only that exact arrangement is rewritten, so a site
 * that merely happens to use a thumb/ folder keeps its real file name.
 */
function largerImageVariant(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!/(?:^|\.)wikimedia\.org$/i.test(parsed.hostname) && !/(?:^|\.)wikipedia\.org$/i.test(parsed.hostname)) {
    return url;
  }
  const match = parsed.pathname.match(/^(.*\/)thumb\/(.+)\/\d+px-([^/]+)$/);
  if (!match) return url;
  const name = match[2].split('/').pop() || '';
  if (name !== match[3]) return url;
  parsed.pathname = match[1] + match[2];
  return parsed.toString();
}

/** Drop tracking parameters that make the same picture look like many different covers. */
function cleanImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    let changed = false;
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(?:utm_|gtm_|fbclid|igshid|source|ref_src)/i.test(key)) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? parsed.toString() : url;
  } catch {
    return url;
  }
}

export function normalizeImageUrl(raw: unknown, pageUrl?: string): string | undefined {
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
  cleaned = largerImageVariant(cleanImageUrl(cleaned));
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
    lower.includes('profile_banners') ||
    lower.includes('abs.twimg.com/') ||
    /\/(?:avatar|logo|icon|placeholder|default-og)[.\/_-]/.test(lower) ||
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

export function imageUrls(values: unknown[], pageUrl: string): string[] {
  const urls = values.flat().map((value) => normalizeImageUrl(value, pageUrl));
  return [...new Set(urls.filter((url): url is string => !!url))];
}
