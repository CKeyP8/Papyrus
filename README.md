# Papyrus

A calm, offline-first personal iOS reader (PWA) for **EPUB books**, **PDF documents**, and adapted articles from **X (Twitter)**, **Reddit**, **Hacker News**, **Medium**, and the web — with multi-provider AI summarization/Q&A and built-in iOS audio read-aloud.

## Features

- **Unified Local Library (IndexedDB + Offline PWA):** Upload `.epub` and `.pdf` files directly from the iPhone **Files** app. Books, highlights, notes, bookmarks, and AI summaries live locally on your device.
- **Original Covers + Platform-Logo Fallbacks:** Uses the post's or book's original cover image first, falling back cleanly to official **X, Reddit, Medium, Hacker News, Substack, EPUB, and PDF** covers when none exists.
- **Dynamic Platform Filter Pills:** Filter pills stay hidden until you add at least one item from that platform/format.
- **Apple Books-Style EPUB & Article Reader:** 4 iOS reading themes (*Paper, Sepia, Quiet, Midnight OLED*), 4 typefaces, dynamic font size/spacing/margins, Paginated & Vertical Scroll modes, highlights (4 colors) + Markdown-exportable Notebook, bookmarks, and in-document search.
- **PDFKit-Inspired PDF Reader:** HiDPI PDF.js canvas rendering, Single Page & Vertical Scroll, Zoom (with double-tap), **Auto-Crop Margins**, 4 PDF color filters (*Original, Sepia, Smart Dark, OLED*), page list/outline, and full-text search.
- **Multi-Provider AI (BYOK):** Switch anytime between **OpenRouter**, **Google Gemini** (free tier), **Groq** (free tier), **OpenAI**, **Anthropic**, or any **Custom OpenAI-compatible URL** for one-tap TL;DR summaries, *"Explain"* on any tapped passage, and interactive Q&A.
- **Audio Read-Aloud:** Starts with free built-in **iOS Native Voices** (prefers Apple Enhanced/Premium voices + Screen Wake Lock), architected cleanly behind `src/platform/speech.ts` for future on-device neural voices (Kokoro-82M) and easy Expo migration.

## Resume an EPUB or article

Tap **Continue Reading** or open any book on your shelf. Papyrus saves each document's position on this device. It uses the passage itself to find your place when the type size or screen dimensions change. Old saved pages are approximated from the paragraph groups used by the previous version. Positions already lost in the old scrolling mode cannot be recovered.

Open **Aa** to switch modes. Existing preferences carry over.

- **Swipe Pages** is the default for new installations. Swipe left to advance or right to go back, including across chapters. You can also tap either edge or use the arrow buttons. Page numbers count the pages in the current chapter. The percentage estimates your progress through the whole book.
- **Vertical Scroll** remembers where you stopped inside the chapter. The bottom slider selects a chapter.

## Install on iPhone (Add to Home Screen — $0/year)

1. Open your deployed GitHub Pages URL in **Safari** on iPhone.
2. Tap the **Share** icon → **Add to Home Screen** → **Add**.
3. *(Optional)* Add a 2-step Apple Shortcut (**Settings → iPhone Share Sheet Shortcut** inside Papyrus) so *Share → Save to Papyrus* works directly from X, Reddit, Medium, and Hacker News.
4. *(Optional)* Upgrade your iPhone voice for free in **Settings → Accessibility → Read & Speak → Voices → English** (download **Ava** or **Zoe** Enhanced/Premium).

## Optional $0/month Cloudflare Worker (CORS-Free Reddit & Medium)

X posts/threads and Hacker News work directly out of the box. For 100% reliable Reddit & Medium extraction:

```bash
cd worker
npx wrangler deploy
```

Paste the resulting `https://papyrus-extractor.<you>.workers.dev` URL into **Papyrus → Settings**.

## Test reading progress

The browser regression test uses Google Chrome and the optional `playwright-core` package. It serves the production build locally, imports a generated EPUB in an isolated browser profile, and checks touch navigation, offline reloads and switching modes.

```bash
npm install --no-save playwright-core
npm run build
node --test tests/reader.browser.cjs
```
