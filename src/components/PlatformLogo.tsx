import './jacket.css';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePapyrusStore } from '../core/store';
import type { PapyrusDocument, PlatformSource } from '../core/types';
import { coverImageCandidates } from '../platform/cover';
import { GenerativeCover, coverPalette } from './GenerativeCover';

export interface PlatformVisualMeta {
  id: PlatformSource;
  label: string;
  fallbackBg: string;
  badgeBg: string;
  badgeFg: string;
  svgPath?: string;
}

/**
 * Official brand vector marks (Simple Icons paths) + fallback cover palettes
 * used when an imported post/book has no original cover image.
 */
export const PLATFORM_META: Record<PlatformSource, PlatformVisualMeta> = {
  x: {
    id: 'x',
    label: 'X',
    fallbackBg: 'linear-gradient(155deg, #161619 0%, #070709 100%)',
    badgeBg: '#000000',
    badgeFg: '#FFFFFF',
    svgPath:
      'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z'
  },
  reddit: {
    id: 'reddit',
    label: 'Reddit',
    fallbackBg: 'linear-gradient(155deg, #FF5700 0%, #C73500 100%)',
    badgeBg: '#FF4500',
    badgeFg: '#FFFFFF',
    svgPath:
      'M12 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0zm5.01 4.744c.688 0 1.25.561 1.25 1.249a1.25 1.25 0 0 1-2.498.056l-2.597-.547-.8 3.747c1.824.07 3.48.632 4.674 1.488.308-.309.73-.5 1.207-.5.968 0 1.754.786 1.754 1.754 0 .716-.435 1.333-1.01 1.614a3.111 3.111 0 0 1 .042.52c0 2.694-3.13 4.87-7.004 4.87-3.874 0-7.004-2.176-7.004-4.87 0-.183.015-.366.043-.534A1.748 1.748 0 0 1 4.028 12c0-.968.786-1.754 1.754-1.754.463 0 .898.196 1.207.49 1.207-.883 2.878-1.45 4.744-1.487l.885-4.182a.342.342 0 0 1 .14-.197.35.35 0 0 1 .238-.042l2.906.617a1.214 1.214 0 0 1 1.108-.701zM9.25 12C8.561 12 8 12.562 8 13.25c0 .687.561 1.248 1.25 1.248.687 0 1.248-.561 1.248-1.249 0-.687-.561-1.249-1.248-1.249zm5.5 0c-.687 0-1.248.561-1.248 1.25 0 .687.561 1.248 1.249 1.248.688 0 1.249-.561 1.249-1.249 0-.687-.562-1.249-1.25-1.249zm-5.466 3.99a.327.327 0 0 0-.231.094.33.33 0 0 0 0 .463c.842.842 2.484.913 2.961.913.477 0 2.119-.07 2.961-.913a.33.33 0 0 0 0-.463.327.327 0 0 0-.463 0c-.655.655-2.034.78-2.498.78-.464 0-1.843-.125-2.498-.78a.327.327 0 0 0-.23-.094z'
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    fallbackBg: 'linear-gradient(155deg, #222222 0%, #0E0E0E 100%)',
    badgeBg: '#12100E',
    badgeFg: '#FFFFFF',
    svgPath:
      'M13.54 12a6.8 6.8 0 01-6.77 6.82A6.8 6.8 0 010 12a6.8 6.8 0 016.77-6.82A6.8 6.8 0 0113.54 12zM20.96 12c0 3.73-1.55 6.75-3.46 6.75-1.9 0-3.46-3.02-3.46-6.75s1.56-6.75 3.46-6.75 3.46 3.02 3.46 6.75zm2.42 0c0 3.51-.53 6.35-1.18 6.35-.65 0-1.18-2.84-1.18-6.35s.53-6.35 1.18-6.35c.65 0 1.18 2.84 1.18 6.35z'
  },
  hn: {
    id: 'hn',
    label: 'HN',
    fallbackBg: 'linear-gradient(155deg, #FF6600 0%, #D94E00 100%)',
    badgeBg: '#FF6600',
    badgeFg: '#FFFFFF',
    svgPath:
      'M0 24V0h24v24H0zM6.951 5.896l4.112 7.708v5.064h1.583v-5.064l4.112-7.708h-1.813l-2.98 5.618-2.978-5.618H6.951z'
  },
  substack: {
    id: 'substack',
    label: 'Substack',
    fallbackBg: 'linear-gradient(155deg, #FF6719 0%, #D44C0A 100%)',
    badgeBg: '#FF6719',
    badgeFg: '#FFFFFF',
    svgPath:
      'M22.539 8.242H1.46V5.406h21.08v2.836zM1.46 10.812V24L12 18.11L22.539 24V10.812H1.46zM22.539 0H1.46v2.836h21.08V0z'
  },
  web: {
    id: 'web',
    label: 'Web',
    fallbackBg: 'linear-gradient(155deg, #2563EB 0%, #1D4ED8 100%)',
    badgeBg: '#2563EB',
    badgeFg: '#FFFFFF',
    svgPath:
      'M12 2a10 10 0 100 20 10 10 0 000-20zm7.93 9h-3.09a15.3 15.3 0 00-1.18-5.08A8.02 8.02 0 0119.93 11zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26zm.81 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.987 7.987 0 015.07 16zm2.95-8H5.07a7.987 7.987 0 014.33-3.56A15.65 15.65 0 008.02 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 01-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z'
  },
  epub: {
    id: 'epub',
    label: 'EPUB',
    fallbackBg: 'linear-gradient(155deg, #16324f 0%, #2a628f 55%, #13293d 100%)',
    badgeBg: '#0A84FF',
    badgeFg: '#FFFFFF'
  },
  pdf: {
    id: 'pdf',
    label: 'PDF',
    fallbackBg: 'linear-gradient(155deg, #331d3d 0%, #632b4f 55%, #1f1126 100%)',
    badgeBg: '#FF3B30',
    badgeFg: '#FFFFFF'
  }
};

export const PlatformGlyph: React.FC<{
  platform: PlatformSource;
  size?: number;
  color?: string;
}> = ({ platform, size = 14, color = '#FFFFFF' }) => {
  const meta = PLATFORM_META[platform];
  if (meta.svgPath) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
        <path d={meta.svgPath} />
      </svg>
    );
  }
  return (
    <span
      style={{
        fontSize: Math.max(8, Math.round(size * 0.62)),
        fontWeight: 800,
        letterSpacing: '0.03em',
        color
      }}
    >
      {meta.label}
    </span>
  );
};

interface ImageLoadState {
  key: string;
  attempt: number;
  loaded: { width: number; height: number } | null;
}

/**
 * Loads a cover image with ordered fallbacks (no-referrer, default referrer, optional worker proxy),
 * rejects tiny tracking pixels on remote URLs, and retries once the browser regains connectivity.
 */
export function useResilientImage(rawSrc?: string) {
  const workerUrl = usePapyrusStore((s) => s.settings.workerUrl);
  const candidates = useMemo(() => coverImageCandidates(rawSrc, workerUrl), [rawSrc, workerUrl]);
  const key = `${rawSrc || ''}|${workerUrl || ''}`;
  const [state, setState] = useState<ImageLoadState>({ key, attempt: 0, loaded: null });
  const imgRef = useRef<HTMLImageElement | null>(null);

  const attempt = state.key === key ? state.attempt : 0;
  const loaded = state.key === key ? state.loaded : null;
  const active = candidates[attempt] ?? null;

  const advance = () => {
    setState((prev) => {
      const cur = prev.key === key ? prev.attempt : 0;
      return { key, attempt: cur + 1, loaded: null };
    });
  };

  const inspect = (el: HTMLImageElement, src: string) => {
    const isRemote = /^https?:\/\//i.test(src);
    const min = isRemote ? 48 : 1;
    if (el.naturalWidth < min || el.naturalHeight < min) {
      advance();
      return;
    }
    setState({ key, attempt, loaded: { width: el.naturalWidth, height: el.naturalHeight } });
  };

  useEffect(() => {
    const el = imgRef.current;
    if (!el || !active || !el.complete || loaded) return;
    inspect(el, active.src);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, active?.src]);

  useEffect(() => {
    if (active || candidates.length === 0) return;
    const onOnline = () => setState({ key, attempt: 0, loaded: null });
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [active, candidates.length, key]);

  return {
    imgRef,
    active,
    loaded,
    onLoad: (e: React.SyntheticEvent<HTMLImageElement>) => {
      if (active) inspect(e.currentTarget, active.src);
    },
    onError: advance
  };
}

/**
 * SmartBookCover:
 * Uses the original post/book/PDF cover when present and loadable. Otherwise shows a
 * generative pattern cover seeded by the title, with the title and source on top.
 * `wide` is the 16:9 article card; the default is a book with a spine.
 */
export const SmartBookCover: React.FC<{
  doc: PapyrusDocument;
  compact?: boolean;
  wide?: boolean;
}> = ({ doc, compact = false, wide = false }) => {
  const meta = PLATFORM_META[doc.platform];
  const { imgRef, active, loaded, onLoad, onError } = useResilientImage(
    doc.hasOriginalCover ? doc.coverImage : undefined
  );
  const showOriginal = Boolean(active);
  const isArticle = doc.kind === 'article';
  const ratio = loaded ? loaded.width / loaded.height : null;
  const useContain = !isArticle
    ? true
    : wide
      ? Boolean(ratio !== null && ratio < 1.15)
      : ratio === null || ratio > 1.15;
  const showBlurredBackdrop = Boolean(showOriginal && isArticle && useContain && loaded && !doc.coverTone);
  const palette = coverPalette(doc.title);
  const background = doc.coverTone || palette.bg;
  const shape = wide
    ? 'aspect-video rounded-[14px]'
    : `aspect-[2/3] ${compact ? 'rounded-[4px]' : 'rounded-[5px_9px_9px_5px]'}`;
  const isIconWordmark = doc.platform === 'x';
  const badge = (
    <span
      className={`cover-badge absolute left-2 top-2 z-10 inline-flex items-center justify-center gap-1 rounded-full text-[10px] font-semibold font-ui ${
        isIconWordmark ? 'w-[22px] h-[22px] p-0' : 'px-2 py-[3px]'
      }`}
      style={{
        background: 'rgba(0,0,0,.5)',
        color: '#fff',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)'
      }}
      aria-label={isIconWordmark ? meta.label : undefined}
      title={meta.label}
    >
      {meta.svgPath && <PlatformGlyph platform={doc.platform} size={isIconWordmark ? 10 : 9} color="#fff" />}
      {!isIconWordmark && meta.label}
    </span>
  );

  if (isArticle && !wide && (!showOriginal || ratio === null || ratio > 1.15)) {
    return (
      <div
        className={'book-cover jacket ' + (compact ? 'mini ' : '') + (showOriginal ? '' : 'pattern')}
        style={{ backgroundColor: doc.jacketColor || '#e5e9ed', color: '#1d3043' }}
      >
        {!showOriginal && <GenerativeCover seed={doc.title} />}
        <div className="stripe">
          <PlatformGlyph platform={doc.platform} size={compact ? 11 : 13} color="currentColor" />
          {!isIconWordmark && <span>{meta.label}</span>}
        </div>
        {showOriginal && active && (
          <img
            key={active.src + active.referrerPolicy}
            className="shot"
            alt=""
            referrerPolicy={active.referrerPolicy}
            src={active.src}
            ref={imgRef}
            onLoad={onLoad}
            onError={onError}
          />
        )}
        <div className="jtitle">{doc.title}</div>
        <div className="jauthor">{doc.author}</div>
      </div>
    );
  }

  return (
    <div
      className={`book-cover ${wide ? 'is-wide' : ''} w-full ${shape} relative overflow-hidden`}
      style={{ background: showOriginal ? background : palette.bg }}
    >
      {showOriginal && active ? (
        <>
          {showBlurredBackdrop && (
            <img
              src={active.src}
              alt=""
              aria-hidden="true"
              referrerPolicy={active.referrerPolicy}
              className="absolute inset-0 w-full h-full object-cover blur-xl scale-125 brightness-[0.45] pointer-events-none"
            />
          )}
          <img
            ref={imgRef}
            key={`${active.src}|${active.referrerPolicy}`}
            src={active.src}
            alt={compact ? '' : doc.title}
            referrerPolicy={active.referrerPolicy}
            className={`absolute inset-0 w-full h-full ${useContain ? 'object-contain' : 'object-cover'}`}
            onLoad={onLoad}
            onError={onError}
          />
        </>
      ) : (
        <GenerativeCover seed={doc.title} wide={wide} />
      )}
      {!compact && (wide || isArticle) && badge}
      {!compact && !showOriginal && !wide && (
        <div
          className="absolute inset-0 z-[5] flex flex-col justify-between p-2.5 pl-3.5"
          style={{ color: palette.fg }}
        >
          <span className="text-[8.5px] font-semibold uppercase tracking-[.14em] opacity-75 font-ui">
            {isArticle ? '' : meta.label}
          </span>
          <span>
            <span className="block font-display font-bold text-[14px] leading-[1.15] line-clamp-4">{doc.title}</span>
            <span className="block text-[9.5px] mt-1 opacity-80 truncate font-ui">{doc.author}</span>
          </span>
        </div>
      )}
    </div>
  );
};
