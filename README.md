# Papyrus

A calm, offline-first personal iOS reader (PWA) for **EPUB books**, **PDF documents**, and adapted articles from **X (Twitter)**, **Reddit**, **Hacker News**, **Medium**, and the web — with multi-provider AI summarization/Q&A and built-in iOS audio read-aloud.

## Features

- **Unified Local Library (IndexedDB + Offline PWA):** Upload `.epub` and `.pdf` files directly from the iPhone **Files** app. Books, highlights, notes, bookmarks, and AI summaries live locally on your device.
- **Covers everywhere:** Every item in the library grid is a 2:3 jacket with the title and author below it. Latest articles keeps its wide 16:9 cards, where the photo bleeds edge to edge. A grid image whose shape is close to 2:3 fills the jacket; a wide article photo or a drawing is shown whole over colours sampled from its own edges, so its writing is never cropped away. Papyrus scores the page's images and keeps looking past the site-wide share banner for the article's own lead photo, fetching up to three in parallel, retrying through the optional Worker and a public image resizer, and saving a local copy for offline reading.
- **Saving a link:** Papyrus tries alternative sources when a service is unavailable. Pictures and captions appear in the article. If a cover is slow to download, you can start reading while it finishes saving in the background.
- **Reading fills the screen:** With the bars hidden, Long scroll runs edge to edge under the status bar and the home indicator. Text still begins below the clock, and reading positions are measured from that line.
- **Dynamic Platform Filter Pills:** Filter pills stay hidden until you add at least one item from that platform/format.
- **Apple Books-Style EPUB & Article Reader:** 4 iOS reading themes (*Paper, Sepia, Quiet, Midnight OLED*), 4 typefaces, dynamic font size/spacing/margins, Pages and Long scroll modes, highlights (4 colors) + Markdown-exportable Notebook, bookmarks, and in-document search.
- **PDFKit-Inspired PDF Reader:** HiDPI PDF.js canvas rendering, Pages & Long scroll, Zoom (with double-tap), **Auto-Crop Margins**, 4 PDF color filters (*Original, Sepia, Smart Dark, OLED*), page list/outline, and full-text search.
- **Multi-Provider AI (BYOK):** Switch anytime between **OpenRouter**, **Google Gemini** (free tier), **Groq** (free tier), **OpenAI**, **Anthropic**, or any **Custom OpenAI-compatible URL** for one-tap TL;DR summaries, *"Explain"* on any tapped passage, and interactive Q&A.
- **Read aloud** with system voices, OpenRouter or a downloadable Kokoro voice pack. Save individual recordings to Files.

## Listen on iPhone

Tap the headphones in the reader or open **Settings → Listen & offline audio**. System speech is the default. Papyrus detects English, French and Mandarin and lets you override the language or preview a voice. The speech engine is independent of the model that translates and summarizes text.

- **Kokoro · OpenRouter** uses your OpenRouter key. You can also try Fish Audio or Voxtral. A preview sends a short example. Generating narration sends the selected text to OpenRouter and its provider. The displayed price is an estimate at the base rate. Providers, availability, rates and free quotas can change.
- **Kokoro · On this device** downloads the model and voices from Hugging Face and runtime files from Papyrus. Allow about 120 MB plus space for recordings. After installation you can generate speech offline. This option is experimental on mobile. Try a short sample first. Speed, battery use and memory limits vary by device. See [voice software notices and source](public/audio-licenses/index.txt).
- **Original**, **English translation** and saved summaries can be narrated separately. Open **Summary → Listen to summary** to hear the displayed summary. In a book you can select a chapter or continue through the end.

For the lock screen, select an AI voice, tap **Download audio**, keep Papyrus open while it prepares the track and tap **Play** once the full recording is ready. Completed recordings are single MP3s. **Listen now** starts with a partial recording while the rest is prepared. Switching to the full track avoids relying on background generation. iOS may suspend the web app, including timers. If playback is interrupted, use **Save MP3 to Files** and play it from Files or another audio app.

Saved sections survive interruptions. Select the same source, chapter range and voice to resume. Changing translation text or voice creates a separate track. Delete recordings in **Saved recordings** or **Settings** to free space or regenerate them. Browser storage can be cleared by the OS, so export recordings you want to keep. Deleting a library item also removes its recordings from Papyrus.

## Organise your library

Tap the heart on a cover to add or remove a favourite. Tap **Favourites** to filter the library. Use **Collections → New collection** to name a collection and choose books, PDFs or articles. The pencil lets you rename a collection, change its items or delete it. Deleting a collection keeps its items in the library.

Use **•••** on a cover to add a title to multiple collections. You can also use the heart and folder in the reader's **Contents** panel. Favourites, collections and reading progress are saved in this browser on this device.

Papyrus checks for missing or blank covers when you open the app online or reconnect. For articles saved from a link, you can also tap **Find cover** or use **••• → Refresh cover**. Only the artwork changes. Sites that block downloads may require an internet connection to show their images.

## Choose an AI model

Choose a provider and enter your API key in **Settings → AI Provider**. The default OpenRouter model is **Gemma 4 31B (free)**, `google/gemma-4-31b-it:free`. You can select another model. Provider limits and fees depend on your choice.

Open **OpenRouter → Choose model** to browse **Picks**, **Free** or **Paid**. Search by name or model ID. The picker requests the public OpenRouter catalog without your key or article text and keeps a copy for offline browsing. The prices are USD per million input and output tokens. The available providers, prices and limits can change. **Free Models Router** automatically chooses a free model. **DeepSeek V4 Flash** is a low-cost paid option for translating and summarizing. You can still type a model ID directly.

## Read articles in English

Once translated, the article’s English title appears in the library and collections. Search works with either title, including when the reader is set to the original language.

Papyrus estimates the article language on your device. Tap **Translate to English** under the article title. If a short or mixed-language post is misidentified, tap the translation icon in the top bar. Translation sends the title, article text and image captions to the configured AI provider. Long articles use several requests. You can pause and resume at the last saved section.

Choose **Original**, **Translated** or **Bilingual** under the title or from the top bar. Bilingual mode pairs each original paragraph with its English translation. The original article stays intact. Completed translations and your chosen view are saved on this device and work offline. Remote pictures may still require a connection. Community comments, EPUBs and PDFs are outside article translation.

To try another translation, tap **Saved offline** or the language icon in the top bar. Optionally enter another model ID for the selected provider, then tap **Replace translation**. This request uses the original article and leaves your default model unchanged. The saved translation stays readable until every section of the replacement has been saved. You can **Resume replacement** after an interruption or **Discard draft** to keep the saved version.

## Translate a summary and ask follow-up questions

Open **Summary** from Continue Reading or the article reader. If you request a new summary while reading in **Translated** or **Bilingual** mode, Papyrus asks for English. Existing summaries stay available. If the summary is in another language, tap **Translate summary to English** to translate just the saved overview and key points. Switch between **Original** and **English** even while offline.

Tap **Ask a follow-up** to discuss the version you are reading. The AI receives the summary, article context and recent messages in that discussion. Tap a paragraph citation to return to the article. Reopen the discussion from **Summary** or **Notebook → Chats**. New requests use your configured provider and may incur charges.

## Save an article to Files

Select the reading language you want, then tap the share icon in the article’s top bar. Choose **PDF** for a paginated copy or **HTML** for a standalone browser document. After preparation, tap **Save to Files** and choose a folder in the share sheet. If file sharing is unavailable, tap **Download**. On iPhone, look in **Files → Downloads** or use **Share → Save to Files** from the preview.

Export runs locally. It includes the title, author, source link, article body, captions and available pictures. Missing images are reported before saving. Private notes, chats and API keys stay out of the file. Some PDF lines use images to render scripts outside the standard PDF fonts. Choose HTML for selectable text in every language.

## Use Notebook

**Notes** opens first. Tap **New note** for an independent note or hold a paragraph in the reader and choose **Note**. Open the passage link on an attached note to return to the text. **Highlights** keeps your marked passages, even when you remove an attached note. **Copy Markdown** includes your personal notes and highlights.

**Chats** lets you search conversations across titles. Use **New chat** to start a separate discussion or **•••** to pin, rename or delete one. The reader’s **Ask** button opens chats for the current item. Older conversations stay with their original document. Only the selected conversation’s recent messages are used for follow-ups.

## Resume an EPUB, PDF or article

Open a title or tap **Continue Reading**. Tap the middle of the text to hide or show the controls without moving your place. EPUBs and PDFs start in **Pages**, and articles start in **Long scroll**. Tap the format in the bottom bar to switch, or choose a format under **Aa**. Each title remembers its format and position, and switching keeps the line you were reading on screen.

- In **Pages**, swipe left to advance and right to go back. You can also tap either edge or use the arrows. Page numbers cover the whole book and adjust to the screen and font size. Right after you open a book or change the text size, they're estimates; they become exact within a few seconds.
- In **Long scroll**, scroll continuously through chapter boundaries. The arrows move by a little less than a screen.
- In either format, drag the bottom slider to jump through the entire document. Open **Contents** for chapter navigation.

New EPUB imports use the publisher's EPUB 2 or EPUB 3 contents when available. Earlier imports kept extracted text without the original EPUB navigation file. If an older book has incorrect chapters, add its original file again to create a new copy. Your existing notes, bookmarks and progress stay with the old copy.

## Install on iPhone (Add to Home Screen — $0/year)

1. Open your deployed GitHub Pages URL in **Safari** on iPhone.
2. Tap the **Share** icon → **Add to Home Screen** → **Add**.
3. *(Optional)* Add a 2-step Apple Shortcut (**Settings → iPhone Share Sheet Shortcut** inside Papyrus) so *Share → Save to Papyrus* works directly from X, Reddit, Medium, and Hacker News.
4. *(Optional)* Upgrade your iPhone voice for free in **Settings → Accessibility → Read & Speak → Voices → English** (download **Ava** or **Zoe** Enhanced/Premium).

## Save a public link

Paste a link in **Add → Web Link** or use the iPhone shortcut. For an X Article, copy the link to the **post that published it** (`x.com/name/status/…`). A direct `x.com/i/article/…` link may lead to a sign-in screen. Share the last post in a thread to include up to 20 earlier posts from the same author.

If a site requires sign-in or the reader services are unavailable, try again later or choose **Paste Text**. To get newly supported pictures inside a previously saved article, import a new copy. **Refresh cover** changes only the library image.

Link imports can send the URL to external services. Papyrus uses FxTwitter and, when needed, VxTwitter for public X posts. It may request a cover for a linked story from Microlink. Web extraction uses Jina Reader, Microlink, the publisher where supported, and your optional Worker. Image retries may use wsrv.nl. Use **Paste Text** for private material.

## Optional Cloudflare Worker

For sites that block browser requests, you can run the included Worker as another extraction route.

```bash
cd worker
npx wrangler deploy
```

Paste the resulting `https://papyrus-extractor.<you>.workers.dev` URL into **Papyrus → Settings**.

## Test the reader and library

The browser tests use Google Chrome and `playwright-core`. They serve the production build locally and use isolated browser profiles to check reading, imports, offline access, model selection, summaries, translations and file exports. The tests simulate AI responses and native file sharing.

```bash
npm ci
npm run build
node --test tests/reader.browser.cjs
```

To run the same tests in WebKit, the engine behind Safari on iPhone, install it once and set `BROWSER=webkit`:

```bash
npx playwright-core install webkit
BROWSER=webkit node --test tests/reader.browser.cjs
```
