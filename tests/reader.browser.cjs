// Run after npm run build, with playwright-core available.
// Chrome by default; set BROWSER=webkit to use Playwright's WebKit (the engine behind iOS Safari).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { PDFDocument } = require('pdf-lib');
const JSZip = require('jszip');
const { chromium, webkit } = require('playwright-core');
const useWebkit = process.env.BROWSER === 'webkit';

async function sampleBook() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file(
    'book.opf',
    `<package>
    <metadata><title>The Far Shore</title><creator>Mara Ellis</creator></metadata>
    <manifest><item id="a" href="a.html"/><item id="b" href="b.html"/></manifest>
    <spine><itemref idref="a"/><itemref idref="b"/></spine>
  </package>`
  );
  const line = 'The lighthouse was still burning when I stepped out onto the quay. ';
  const paragraphs = Array.from({ length: 30 }, (_, i) => `<p>Passage ${i}. ${line.repeat(i === 3 ? 80 : 5)}</p>`);
  zip.file('a.html', '<body><h1>The crossing</h1>' + paragraphs.join('') + '</body>');
  zip.file('b.html', '<body><h1>The headland</h1><p>' + line.repeat(30) + '</p></body>');
  return {
    name: 'sample.epub',
    mimeType: 'application/epub+zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  };
}

async function samplePdf(pages = 12) {
  // A small hand-written PDF. Every fourth page is landscape so pages differ in height.
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (let i = 0; i < pages; i++) {
    const [w, h] = i % 4 === 3 ? [792, 612] : [612, 792];
    const text = `BT /F1 36 Tf 72 ${h - 120} Td (Sheet ${i + 1}) Tj ET`;
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    const content = objects.length;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`
    );
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  let body = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return at;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return { name: 'sheets.pdf', mimeType: 'application/pdf', buffer: Buffer.from(body, 'latin1') };
}

async function reader(t) {
  const { preview } = await import('vite');
  const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = useWebkit ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: !useWebkit,
    hasTouch: true
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(8000);
  // Keep the public image proxy offline. Tests that mock fetch wrap this one.
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, options) =>
      String(input).startsWith('https://wsrv.nl/')
        ? Promise.resolve(new Response('', { status: 404 }))
        : nativeFetch(input, options);
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const button = (name) => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
  const click = (name) => button(name).click();
  const view = page.locator('.text-viewport');
  const slider = page.locator('.reading-progress');
  const scrollTop = () => view.evaluate((el) => el.scrollTop);
  const settle = () => page.waitForTimeout(300);
  const position = () =>
    slider.evaluate((el) => ({
      page: Number(el.dataset.page),
      total: Number(el.dataset.pages),
      progress: Number(el.value)
    }));
  /** The character at the top-left of the reading area. */
  const caret = () =>
    view.evaluate((el) => {
      const box = el.getBoundingClientRect();
      for (let y = box.top + 2; y < box.bottom; y += 3) {
        for (const x of [box.left + 2, box.left + 24, box.left + 60]) {
          const r = document.caretRangeFromPoint(x, y);
          const node = r?.startContainer;
          const block = node?.parentElement?.closest('[data-paragraph]');
          if (node?.nodeType === 3 && block && el.contains(block) && node.parentElement.closest('[data-text]'))
            return {
              chapter: block.closest('[data-chapter]')?.dataset.chapter,
              paragraph: block.dataset.paragraph,
              offset: r.startOffset
            };
        }
      }
      return null;
    });
  /** Whether a character is fully inside the reading area. */
  const shows = (c, partial = false) =>
    view.evaluate(
      (el, [c, partial]) => {
        const text = el.querySelector(
          `[data-chapter="${c.chapter}"] [data-paragraph="${c.paragraph}"] [data-text]`
        )?.firstChild;
        if (!text) return false;
        const range = document.createRange();
        range.setStart(text, c.offset);
        range.setEnd(text, c.offset + 1);
        const r = range.getClientRects()[0];
        const box = el.getBoundingClientRect();
        if (partial) return !!r && r.bottom > box.top && r.top < box.bottom;
        return (
          !!r &&
          r.left >= box.left - 1 &&
          r.right <= box.right + 1 &&
          r.top >= box.top - 1 &&
          r.bottom <= box.bottom + 1
        );
      },
      [c, partial]
    );
  async function swipe(from, to, dy = 0) {
    await page.evaluate(
      ([from, to, dy]) => {
        const el = document.querySelector('.reader-body');
        // Desktop WebKit has no Touch constructor; React only reads these fields.
        const touch = (x, y) => ({ identifier: 1, target: el, clientX: x, clientY: y });
        const fire = (type, x, y, active) => {
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(event, 'touches', { value: active ? [touch(x, y)] : [] });
          Object.defineProperty(event, 'changedTouches', { value: [touch(x, y)] });
          el.dispatchEvent(event);
        };
        fire('touchstart', from, 320, true);
        fire('touchmove', to, 320 + dy, true);
        fire('touchend', to, 320 + dy, false);
      },
      [from, to, dy]
    );
    await page.waitForTimeout(120);
  }
  const contents = () => page.getByTitle('Contents, Bookmarks & Notes').click();
  async function upload(book) {
    await click('Add');
    await click('iPhone Files');
    await page.locator('input[type=file]').setInputFiles(book);
    await page.locator('.text-viewport, [data-pdf-page]').first().waitFor();
  }
  return {
    page,
    view,
    slider,
    position,
    button,
    click,
    scrollTop,
    settle,
    caret,
    shows,
    swipe,
    contents,
    upload,
    errors
  };
}

test('pages across chapters, touch, offline resume and exact format round trips', async (t) => {
  const { page, view, slider, position, click, scrollTop, settle, caret, shows, swipe, upload, contents, errors } =
    await reader(t);
  const resume = async () => {
    await page.getByText('Continue Reading', { exact: true }).click();
    await view.waitFor();
    await settle();
  };
  await upload(await sampleBook());
  await settle();
  assert.equal(await page.getByRole('button', { name: 'Article translation' }).count(), 0);
  const start = await position();
  assert.equal(start.page, 1);
  assert.ok(start.total > 6);
  await swipe(307, 55);
  await swipe(307, 55);
  const third = await position();
  assert.equal(third.page, 3);
  assert.ok(third.progress > start.progress);
  await swipe(195, 190, 170);
  assert.deepEqual(await position(), third);
  const line = await caret();
  assert.ok(line && Number(line.paragraph) > 0);
  await click('Library');
  await resume();
  assert.deepEqual(await position(), third);
  assert.deepEqual(await caret(), line);
  await page.context().setOffline(true);
  await page.reload();
  await resume();
  assert.deepEqual(await position(), third);
  assert.deepEqual(await caret(), line);

  // Chapter boundaries in both directions.
  await contents();
  await page.locator('.anim-sheet').getByText('The headland', { exact: true }).click();
  const second = await position();
  assert.ok(second.page > third.page && second.page <= start.total);
  assert.equal((await caret()).chapter, '1');
  await swipe(55, 307);
  const lastInFirst = await position();
  assert.equal(lastInFirst.page, second.page - 1);
  assert.equal((await caret()).chapter, '0');
  await swipe(307, 55);
  assert.deepEqual(await position(), second);
  await slider.press('End');
  const end = await position();
  assert.deepEqual(end, { page: end.total, total: end.total, progress: 10001 });
  await slider.press('Home');
  assert.equal((await position()).page, 1);

  // Long scroll keeps its exact offset through the library, reloads and Pages.
  await click('Switch to long scroll');
  await view.evaluate((el) => (el.scrollTop = 2117));
  await settle();
  await click('Library');
  await resume();
  assert.equal(await scrollTop(), 2117);
  await view.evaluate((el) => {
    el.scrollTop = 4111;
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.reload();
  await resume();
  assert.equal(await scrollTop(), 4111);
  const top = await caret();
  await page.getByTitle('Themes & Typography').click();
  await click('Pages');
  assert.ok((await position()).page > 1);
  assert.ok(await shows(top), 'the line at the top of Long scroll is on the page');
  await click('Switch to long scroll');
  assert.equal(await scrollTop(), 4111);

  // Many round trips, from anywhere in the book.
  for (const y of [350, 1290, 2604, 3333, 5020]) {
    await view.evaluate((el, y) => (el.scrollTop = Math.min(y, el.scrollHeight - el.clientHeight)), y);
    await settle();
    const at = await scrollTop();
    const first = await caret();
    await click('Switch to pages');
    assert.ok(await shows(first), `Pages shows the line from offset ${at}`);
    await click('Switch to long scroll');
    assert.equal(await scrollTop(), at, `Long scroll returns to ${at}`);
  }

  // Changing the text size keeps the same line in both formats.
  await view.evaluate((el) => (el.scrollTop = 2900));
  await settle();
  const kept = await caret();
  const typography = () => page.getByTitle('Themes & Typography').click();
  const close = async () => {
    await page.keyboard.press('Escape');
    await settle();
  };
  await typography();
  await click('A+');
  await click('A+');
  await close();
  const after = await view.evaluate((el) => el.scrollTop);
  assert.ok(await shows(kept, true), `Long scroll keeps the line after a size change (${after})`);
  await typography();
  await click('Pages');
  await settle();
  assert.ok(await shows(kept, true), 'Pages shows the line after a size change in Long scroll');
  await typography();
  await click('A−');
  await close();
  assert.ok(await shows(kept), 'Pages keeps the line after a size change');
  assert.deepEqual(errors, []);
});

async function longBook(chapters = 40) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  const ids = Array.from({ length: chapters }, (_, i) => 'c' + i);
  zip.file(
    'book.opf',
    `<package><metadata><title>Long Tides</title><creator>Ines Moreau</creator></metadata><manifest>${ids
      .map((id) => `<item id="${id}" href="${id}.html"/>`)
      .join('')}</manifest><spine>${ids.map((id) => `<itemref idref="${id}"/>`).join('')}</spine></package>`
  );
  const line = 'The tide came in over the flats and every channel filled with light before the gulls returned. ';
  ids.forEach((id, i) =>
    zip.file(
      id + '.html',
      `<body><h1>Tide ${i + 1}</h1>` +
        Array.from(
          { length: 6 + (i % 5) * 3 },
          (_, k) => `<p>Tide ${i + 1}.${k}. ${line.repeat(2 + ((i + k) % 4))}</p>`
        ).join('') +
        '</body>'
    )
  );
  return {
    name: 'tides.epub',
    mimeType: 'application/epub+zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  };
}

test('long book: page numbers become exact and run continuously across chapters', async (t) => {
  const { page, slider, position, click, caret, upload, errors } = await reader(t);
  await upload(await longBook(40));
  const began = Date.now();
  // Background measuring finishes when the total stops changing.
  let total = 0;
  for (let stable = 0; stable < 5; ) {
    await page.waitForTimeout(200);
    const now = (await position()).total;
    stable = now === total ? stable + 1 : 0;
    total = now;
  }
  const measuredIn = Date.now() - began;
  assert.ok(measuredIn < 15000, `measured 40 chapters in ${measuredIn}ms`);
  await slider.press('End');
  const end = await position();
  assert.equal(end.page, end.total);
  await slider.press('Home');
  let previous = await position();
  let chapter = (await caret()).chapter;
  let crossed = 0;
  for (let i = 0; i < 60; i++) {
    await click('Next page');
    const now = await position();
    assert.equal(now.page, previous.page + 1, `page ${previous.page} is followed by ${previous.page + 1}`);
    assert.equal(now.total, previous.total);
    const c = (await caret()).chapter;
    if (c !== chapter) crossed++;
    chapter = c;
    previous = now;
  }
  assert.ok(crossed >= 3, `crossed ${crossed} chapter boundaries`);
  for (let i = 0; i < 20; i++) {
    await click('Previous page');
    const now = await position();
    assert.equal(now.page, previous.page - 1);
    previous = now;
  }
  assert.deepEqual(errors, []);
});

test('PDF pages and long scroll keep the exact page and offset', async (t) => {
  const { page, click, settle, upload, errors } = await reader(t);
  await upload(await samplePdf(12));
  assert.equal(await page.getByRole('button', { name: 'Article translation' }).count(), 0);
  const current = () => page.locator('.reading-progress').evaluate((el) => Number(el.dataset.page));
  const scroller = page.locator('[data-pdf-scroll]');
  const top = () => scroller.evaluate((el) => el.scrollTop);
  await page.locator('[data-pdf-page] canvas').first().waitFor();
  assert.equal(await current(), 1);
  await click('Next PDF Page');
  await click('Next PDF Page');
  assert.equal(await current(), 3);

  await click('Switch to long scroll');
  await scroller.waitFor();
  await settle();
  // Page 3 starts at the top of the screen.
  const gap = await page.evaluate(() => {
    const s = document.querySelector('[data-pdf-scroll]').getBoundingClientRect().top;
    return document.querySelector('[data-pdf-page="2"]').getBoundingClientRect().top - s;
  });
  assert.ok(Math.abs(gap - 80) < 2, `page 3 is at the top (${gap})`);

  // Rendering pages never moves the ones on screen.
  await scroller.evaluate((el) => (el.scrollTop = 4321));
  await settle();
  await page.waitForTimeout(600);
  assert.equal(await top(), 4321);
  const middle = await current();
  assert.ok(middle > 3);

  await click('Switch to pages');
  assert.equal(await current(), middle);
  await click('Switch to long scroll');
  await scroller.waitFor();
  await settle();
  assert.equal(await top(), 4321);

  await click('Library');
  await page.reload();
  await page.getByText('Continue Reading', { exact: true }).click();
  await scroller.waitFor();
  await settle();
  assert.equal(await top(), 4321);
  assert.equal(await current(), middle);
  assert.deepEqual(errors, []);
});

async function splitBook(v) {
  const z = new JSZip();
  z.file('mimetype', 'application/epub+zip');
  z.file(
    'META-INF/container.xml',
    '<container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>'
  );
  z.file(
    'OPS/package.opf',
    // EPUB 2 books often name an XHTML cover page instead of the image itself.
    `<package xmlns="http://www.idpf.org/2007/opf" version="${v}.0"><metadata><title>Walking home</title><creator>Arlo Reed</creator><meta name="cover" content="${v === 2 ? 'cp' : 'c'}"/></metadata><manifest>
 <item id="c" href="wide.svg" media-type="image/svg+xml"/>
 <item id="cp" href="Text/cover.xhtml" media-type="application/xhtml+xml"/>
 <item id="t" href="toc/index.${v === 3 ? 'xhtml' : 'ncx'}" ${v === 3 ? 'properties="nav" media-type="application/xhtml+xml"' : 'media-type="application/x-dtbncx+xml"'}/>
 <item id="a" href="one%20file.xhtml"/><item id="b" href="second.xhtml"/><item id="d" href="end.xhtml"/>
 </manifest><spine toc="t"><itemref idref="a"/><itemref idref="b"/><itemref idref="d"/></spine></package>`
  );
  z.file(
    'OPS/wide.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#4178df"/><circle cx="400" cy="225" r="180" fill="gold"/></svg>'
  );
  z.file(
    'OPS/Text/cover.xhtml',
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink"><body><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><image width="800" height="450" xlink:href="../wide.svg"/></svg></body></html>'
  );
  const sections = [
    ['Rain', 'one%20file.xhtml#first'],
    ['Light', 'one%20file.xhtml#two'],
    ['Green', 'end.xhtml#last']
  ];
  z.file(
    'OPS/toc/index.' + (v === 3 ? 'xhtml' : 'ncx'),
    v === 3
      ? '<html><body><nav epub:type="toc">' +
          sections.map(([t, u]) => '<a href="../' + u + '">' + t + '</a>').join('') +
          '</nav><nav epub:type="page-list"><a href="../one%20file.xhtml#p33">33</a></nav></body></html>'
      : '<ncx><navMap>' +
          sections
            .map(
              ([t, u]) =>
                '<navPoint><navLabel><text>' + t + '</text></navLabel><content src="../' + u + '"/></navPoint>'
            )
            .join('') +
          '</navMap></ncx>'
  );
  const text = (title, n) =>
    Array.from(
      { length: n },
      (_, i) =>
        '<p>' +
        title +
        ' ' +
        i +
        '. ' +
        'The rain left a silver trace on the stones and for a moment the path seemed to run straight into the river. '.repeat(
          2
        ) +
        '</p>'
    ).join('');
  z.file(
    'OPS/one file.xhtml',
    '<body><section id="first"><h1>Rain</h1>' +
      text('Rain', 14) +
      '</section><a id="two"></a><h1>Light</h1>' +
      text('Light', 7) +
      '</body>'
  );
  z.file('OPS/second.xhtml', '<body>' + text('Middle', 4) + '</body>');
  z.file('OPS/end.xhtml', '<body><h1 id="last">Green</h1>' + text('Green', 14) + '</body>');
  return {
    name: 'home.epub',
    mimeType: 'application/epub+zip',
    buffer: await z.generateAsync({ type: 'nodebuffer' })
  };
}

test('EPUB 2 and 3 contents follow internal anchors, skip page lists and join split chapters', async (t) => {
  const { page, view, click, position, caret, contents, upload, errors } = await reader(t);
  for (const version of [2, 3]) {
    await upload(await splitBook(version));
    assert.deepEqual(await view.locator('h2').allTextContents(), ['Rain']);
    await contents();
    await page.locator('.anim-sheet').getByText('Green', { exact: true }).click();
    assert.ok((await position()).page > 1);
    assert.equal((await caret()).chapter, '2');
    await click('Switch to long scroll');
    assert.deepEqual(await view.locator('h2').allTextContents(), ['Rain', 'Light', 'Green']);
    assert.equal(await view.locator('[data-chapter="1"] p').count(), 11);
    await contents();
    await page.locator('.anim-sheet').getByText('Light', { exact: true }).click();
    // Long scroll runs under the status bar; reading starts at the scroll padding.
    const heading = await view.locator('section[data-chapter="1"] header').boundingBox();
    const readTop = await view.evaluate((el) => el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).scrollPaddingTop));
    assert.ok(Math.abs(heading.y - readTop) < 2);
    await click('Library');
    await page
      .locator('.book-cover img')
      .first()
      .evaluate((el) => el.decode());
    const sizes = await page.locator('.book-cover').evaluateAll((nodes) =>
      nodes.map((el) => ({
        count: el.querySelectorAll('img').length,
        fit: getComputedStyle(el.querySelector('img')).objectFit
      }))
    );
    assert.ok(sizes.length > 1 && sizes.every((row) => row.count === 1 && row.fit === 'cover'));
  }
  assert.deepEqual(errors, []);
});

test('collections, favourites, changing an article format and organising a book from Contents', async (t) => {
  const { page, button, click, position, caret, scrollTop, settle, upload, contents, view, errors } = await reader(t);
  const name = page.getByRole('textbox', { name: 'Collection name' });
  const dialog = page.getByRole('dialog');
  const choose = (label) => dialog.getByText(label, { exact: true }).click();
  const book = 'The Far Shore';
  const article = 'An evening walk';
  const favourite = 'Favourite ' + book;
  await upload(await sampleBook());
  await settle();
  await click('Next page');
  const coords = { at: await position(), line: await caret() };
  const here = async () => ({ at: await position(), line: await caret() });
  await contents();
  await click(favourite);
  await click('Organise ' + book);
  await click('New collection');
  await name.fill('Weekend');
  await click('Save');
  await click('Done');
  await click('Close contents');
  assert.deepEqual(await here(), coords);
  await click('Library');
  await click('Add');
  await click('Paste Text');
  await page.getByPlaceholder('Title (optional)').fill(article);
  await page.locator('textarea').fill('A walk along a quiet street. '.repeat(450));
  await click('Save to Library');
  await button('Switch to pages').waitFor();
  await view.evaluate((el) => (el.scrollTop = 1155));
  await settle();
  await click('Switch to pages');
  assert.ok((await position()).page > 1);
  await click('Library');
  // This article is on both Latest articles and All items.
  const manual = page.locator('.grid .shelf-item:has(.is-article)');
  assert.equal(await manual.locator('.original-caption').getByText(article).isVisible(), true);
  assert.equal(await manual.locator('.book-cover').getByText(article).count(), 0);
  assert.equal(await button('Find cover').count(), 0);
  await button('Organise ' + article)
    .last()
    .click();
  await choose('Weekend');
  await click('New collection');
  await name.fill(' Weekend ');
  assert.equal(await button('Save').isDisabled(), true);
  await name.fill('Walking');
  await click('Save');
  await click('Done');
  await page.reload();
  await click('Collections');
  await page.getByText('Favourites', { exact: true }).click();
  await page.getByRole('heading', { name: 'Favourites' }).waitFor();
  assert.equal(await button('Read ' + article).count(), 0);
  assert.equal(await button(favourite).getAttribute('aria-pressed'), 'true');
  await click('Read ' + book);
  await settle();
  assert.deepEqual(await here(), coords);
  await click('Library');
  await page.getByText('Weekend', { exact: true }).click();
  await page.getByText('2 items', { exact: true }).waitFor();
  await click('Read ' + article);
  await click('Switch to long scroll');
  assert.equal(await scrollTop(), 1155);
  await click('Library');
  await click('Edit Walking');
  await name.fill('Short reads');
  await click('Save');
  await page.getByText('Short reads', { exact: true }).click();
  await page.getByText('1 item', { exact: true }).waitFor();
  await button('Collections').last().click();
  await click('Edit Short reads');
  await click('Delete collection');
  await click('Confirm deletion');
  await click('Library');
  await button('All (2)').waitFor();
  await click('Organise ' + book);
  await click('Remove from library');
  await click('Confirm removal from library');
  await button('All (1)').waitFor();
  await page.reload();
  await click('Collections');
  await page.getByText('0 saved items', { exact: true }).waitFor();
  await button(/Weekend 1 item/).waitFor();
  assert.deepEqual(errors, []);
});

async function inDb(page, run) {
  await page.evaluate(async (code) => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open('papyrus-reader-db');
      r.onsuccess = () => resolve(r.result);
    });
    const tx = db.transaction(['documents', 'meta', 'highlights'], 'readwrite');
    const docs = tx.objectStore('documents');
    const all = docs.getAll();
    await new Promise((resolve, reject) => {
      all.onsuccess = () => {
        const d = all.result[0];
        if (code === 'legacy') {
          d.chatHistory = [
            { id: 'a', role: 'user', content: 'Earlier question', createdAt: 100 },
            { id: 'b', role: 'assistant', content: 'Earlier answer', createdAt: 101 }
          ];
          d.summary = { tldr: ' ', bullets: [] };
          tx.objectStore('highlights').put({
            id: 'h',
            docId: d.id,
            chapterIdx: 0,
            pageIdx: 0,
            paraId: d.chapters[0].paragraphs[5].id,
            text: 'A passage',
            color: 'yellow',
            note: '',
            createdAt: Date.now()
          });
          docs.put(d);
          tx.objectStore('meta').put({
            key: 'settings',
            data: { ai: { provider: 'custom', customBaseUrl: 'https://provider.test/ask' } }
          });
        } else if (code === 'transparent' || code === 'matte') {
          // Previous WebKit imports could have full dimensions and no visible pixels.
          const frame = document.createElement('canvas');
          frame.width = 1200;
          frame.height = 675;
          if (code === 'matte') {
            const ctx = frame.getContext('2d');
            ctx.fillStyle = '#18202c';
            ctx.fillRect(0, 0, frame.width, frame.height);
          }
          d.hasOriginalCover = true;
          d.coverTone = 'linear-gradient(180deg,rgb(0,0,0),rgb(0,0,0))';
          d.coverImage = frame.toDataURL(code === 'matte' ? 'image/jpeg' : 'image/webp');
          docs.put(d);
        } else {
          d.hasOriginalCover = false;
          delete d.coverImage;
          docs.put(d);
        }
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, run);
}

test('full-bleed portrait, wide original, offline cover, automatic repair and stable reader controls', async (t) => {
  const { page, button, click, view, settle, position, errors } = await reader(t);
  // Mock fetch inside the page. WebKit's service worker can bypass Playwright routes.
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.microlink.io/'))
        return Response.json({ data: { image: { url: 'https://media.test/broken.jpg' } } });
      if (url.startsWith('https://r.jina.ai/'))
        return Response.json({
          data: {
            title: 'An article',
            content: 'A paragraph that fills up the reading screen with some words.\n\n'.repeat(70),
            images: { hero: 'https://media.test/good.jpg' }
          }
        });
      if (!url.startsWith('https://media.test/')) return nativeFetch(input, options);
      if (url.endsWith('broken.jpg'))
        return new Response('invalid image', { headers: { 'Content-Type': 'image/jpeg' } });
      sessionStorage.good = String(Number(sessionStorage.good || 0) + 1);
      return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#be866e"/></svg>',
        { headers: { 'Content-Type': 'image/svg+xml' } }
      );
    };
  });
  const attempts = () => page.evaluate(() => Number(sessionStorage.good));
  await page.goto(page.url() + '?add=https://example.test/story');
  await view.waitFor();
  await view.evaluate((el) => (el.scrollTop = 920));
  await settle();
  for (const mode of ['scroll', 'paged']) {
    if (mode === 'paged') {
      await click('Switch to pages');
      await settle();
    }
    const geometry = () =>
      view.evaluate((el) => [
        el.clientHeight,
        el.scrollTop,
        el.firstElementChild.style.transform,
        el.querySelector('[data-paragraph="8"]').getBoundingClientRect().top
      ]);
    const before = await geometry(),
      at = await position();
    for (let n = 0; n < 2; n++) {
      await page.mouse.click(195, 390);
      await settle();
      assert.equal(await page.locator('.chrome-hidden').count(), n === 0 ? 1 : 0);
      assert.deepEqual(await geometry(), before);
      assert.deepEqual(await position(), at);
      if (mode === 'scroll') {
        // With the bars hidden, long scroll runs to every edge of the screen.
        const box = await view.boundingBox();
        const size = page.viewportSize();
        assert.equal(Math.round(box.y), 0);
        assert.equal(Math.round(box.height), size.height);
        // Text still begins below the status bar rather than under the clock:
        // scroll padding and the flow's top padding both leave that line clear.
        const pads = await view.evaluate((el) => [
          parseFloat(getComputedStyle(el).scrollPaddingTop),
          parseFloat(getComputedStyle(el.firstElementChild).paddingTop)
        ]);
        assert.ok(pads[0] >= 12 && pads[0] === pads[1], pads.join(','));
      }
    }
  }
  await click('Library');
  const cover = page.locator('.latest-item .book-cover img');
  await cover.waitFor();
  assert.equal(await attempts(), 1);
  // Latest articles is a 16:9 card where the photo bleeds edge to edge; the title stays below.
  assert.ok(
    await cover.evaluate(
      async (el) => {
        await el.decode();
        const box = el.getBoundingClientRect();
        const frame = el.parentElement.getBoundingClientRect();
        const caption = el.closest('.shelf-item').querySelector('.original-caption');
        return el.src.startsWith('data:image/') &&
          Math.abs(el.naturalWidth / el.naturalHeight - 16 / 9) < 0.01 &&
          Math.abs(frame.width / frame.height - 16 / 9) < 0.02 &&
          ['top', 'left', 'width', 'height'].every((key) => Math.abs(box[key] - frame[key]) < 1) &&
          getComputedStyle(el).objectFit === 'cover' &&
          !el.parentElement.textContent.includes('An article') &&
          caption.innerText.includes('An article') && caption.getBoundingClientRect().top >= frame.bottom;
      }
    )
  );
  // Grid always crops to 2:3; Latest articles stays 16:9. Neither prints title on photo.
  const grid = page.locator('.grid .shelf-item:has(.is-article) .book-cover');
  const gridImage = grid.locator('img');
  await gridImage.waitFor();
  assert.equal(await gridImage.getAttribute('src'), await cover.getAttribute('src'));
  assert.ok(await grid.evaluate((el) => Math.abs(el.clientWidth / el.clientHeight - 2 / 3) < 0.01));
  assert.equal(await gridImage.evaluate((el) => getComputedStyle(el).objectFit), 'cover');
  assert.equal(await page.locator('.book-cover .font-display').count(), 0, 'no titles printed on covers');
  await page.context().setOffline(true);
  await page.reload();
  await cover.waitFor();
  assert.equal(await attempts(), 1);
  await inDb(page, 'clear cover');
  await page.reload();
  const findCover = () => page.getByRole('button', { name: 'Find cover', exact: true });
  await findCover().first().waitFor();
  assert.equal(await attempts(), 1);
  await page.context().setOffline(false);
  await cover.waitFor();
  assert.equal(await attempts(), 2);
  for (const [index, type] of ['transparent', 'matte'].entries()) {
    await inDb(page, type);
    await page.reload();
    await page.waitForFunction((n) => Number(sessionStorage.good) === n, index + 3);
    await page.waitForFunction(() => {
      const el = document.querySelector('.latest-item .book-cover img');
      return el?.naturalWidth === 640 && el.src.startsWith('data:image/');
    });
    assert.equal(await attempts(), index + 3, 'only one repair for the grid, wide and compact covers');
  }
  await button('Read An article').last().click();
  await button('Switch to long scroll').waitFor();
  assert.ok((await position()).page > 1);
  assert.deepEqual(errors, []);
});

async function savedArticles(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('papyrus-reader-db');
      req.onsuccess = () => resolve(req.result);
    });
    const docs = await new Promise((resolve) => {
      const req = db.transaction('documents').objectStore('documents').getAll();
      req.onsuccess = () => resolve(req.result);
    });
    db.close();
    return docs.map((doc) => ({ title: doc.title, paragraphs: doc.chapters[0].paragraphs,
      lead: doc.coverLead, offline: !!doc.coverImage?.startsWith('data:image/'), aspect: doc.coverAspect }));
  });
}

test('X article share URL preserves keyed media in order and saves only the declared cover', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url === 'https://api.fxtwitter.com/i/status/9876543210987654321') {
        return Response.json({ tweet: { id: '9876543210987654321', text: '', article: {
          title: 'Field notes',
          cover_media: { media_info: { original_img_url: 'https://media.test/cover.jpg' } },
          media_entities: [
            { media_id: '333', media_info: { original_img_url: 'https://media.test/third.jpg' } },
            { media_id: '222', media_info: { original_img_url: 'https://media.test/second.jpg' } }
          ],
          content: {
            blocks: [
              { text: 'At the beginning.' },
              { type: 'atomic', text: ' ', entityRanges: [{ key: 0 }] },
              { type: 'atomic', text: ' ', entityRanges: [{ key: 4 }] },
              { text: 'A turning point.' },
              { type: 'atomic', text: ' ', entityRanges: [{ key: 9 }] },
              { text: 'At the end.' }
            ],
            entityMap: [
              { key: '9', value: { type: 'MEDIA', data: { mediaItems: [{ mediaId: '333' }] } } },
              { key: '4', value: { type: 'MEDIA', data: { mediaItems: [{ mediaId: '222' }] } } },
              { key: '0', value: { type: 'DIVIDER', data: {} } }
            ]
          }
        } } });
      }
      if (url.startsWith('https://media.test/')) {
        sessionStorage.probes = (sessionStorage.probes || '') + url;
        return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="240"><rect width="600" height="240" fill="green"/></svg>', { headers: { 'Content-Type': 'image/svg+xml' } });
      }
      if (url.startsWith('https:')) throw new TypeError('unexpected service');
      return nativeFetch(input, options);
    };
  });
  await click('Add');
  await page.locator('input[type=url]').fill('x.com/i/web/status/9876543210987654321?s=12');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [doc] = await savedArticles(page);
  assert.equal(doc.title, 'Field notes');
  assert.deepEqual(doc.paragraphs.map((p) => p.imageUrl || p.text), [
    'At the beginning.', 'https://media.test/second.jpg', 'A turning point.', 'https://media.test/third.jpg', 'At the end.'
  ]);
  assert.ok(doc.offline && doc.aspect === 2.5);
  assert.equal(await page.evaluate(() => sessionStorage.probes), 'https://media.test/cover.jpg');
  assert.deepEqual(errors, []);
});

test('a failed full-size X cover retries the same photo before other artwork', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.fxtwitter.com/')) return Response.json({ tweet: {
        article: {
          title: 'The birds of winter',
          cover_media: { media_info: { original_img_url: 'https://pbs.twimg.com/media/cover_1-A.jpg' } },
          media_entities: [{ media_info: { original_img_url: 'https://media.test/other.jpg' } }],
          content: { blocks: [{ text: 'An early morning on the lake.' }] }
        }
      } });
      if (url.startsWith('https:')) {
        sessionStorage.photos = (sessionStorage.photos || '') + url + '\n';
        if (url.endsWith('.jpg')) throw new TypeError('Image transfer failed');
        if (url.endsWith('name=small')) return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="272"><rect width="680" height="272" fill="green"/></svg>',
          { headers: { 'Content-Type': 'image/svg+xml' } });
        return new Response('', { status: 404 });
      }
      return original(input, options);
    };
  });
  await click('Add');
  await page.locator('input[type=url]').fill('https://x.com/birds/status/333');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [doc] = await savedArticles(page);
  assert.ok(doc.offline && doc.aspect === 2.5);
  assert.equal(doc.lead, 'https://pbs.twimg.com/media/cover_1-A.jpg');
  assert.deepEqual(await page.evaluate(() => sessionStorage.photos.trim().split('\n')), [
    'https://pbs.twimg.com/media/cover_1-A.jpg',
    'https://pbs.twimg.com/media/cover_1-A?format=jpg&name=small'
  ]);
  assert.deepEqual(errors, []);
});

test('X fallback recovers a photo post and never saves previews or login pages', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.fxtwitter.com/')) return new Response('Gateway failed', { status: 503 });
      if (url.startsWith('https://api.vxtwitter.com/')) return Response.json({
        tweetID: '55', user_screen_name: 'autumn', text: 'The changing seasons',
        media_extended: [{ type: 'image', url: 'https://media.test/leaves.jpg' }]
      });
      if (url.startsWith('https://api.microlink.io/')) return Response.json({ data: {
        title: 'X', article: '<p>JavaScript is not available.</p>', image: { url: 'https://abs.twimg.com/default-og.jpg' }
      } });
      if (url.startsWith('https://r.jina.ai/')) return Response.json({ data: {
        title: 'X - The Everything App', content: 'See what’s happening\n\nContinue with Google\n\nLog in'
      } });
      if (url === 'https://media.test/leaves.jpg') return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="660" height="330"><rect width="660" height="330" fill="red"/></svg>',
        { headers: { 'Content-Type': 'image/svg+xml' } });
      return nativeFetch(input, options);
    };
  });
  const shared = 'https://x.com/i/article/1111';
  await page.goto(page.url() + '?add=' + encodeURIComponent(shared));
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /public X post/);
  assert.equal(await page.locator('input[type=url]').inputValue(), shared);
  assert.deepEqual(await savedArticles(page), []);
  await page.locator('input[type=url]').fill('javascript:alert(1)');
  await click('Adapt Into Readable Article');
  assert.match(await alert.innerText(), /valid web link/);
  await page.locator('input[type=url]').fill('https://mobile.twitter.com/autumn/status/55/photo/1');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [doc] = await savedArticles(page);
  assert.equal(doc.paragraphs[0].text, 'The changing seasons');
  assert.equal(doc.paragraphs[1].imageUrl, 'https://media.test/leaves.jpg');
  assert.ok(doc.offline);
  assert.deepEqual(errors, []);
});

test('an X preview alone is rejected and the full-body retry accepts a complete article', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.fxtwitter.com/2/status/')) {
        if (!sessionStorage.retry) return Response.json({ status: { text: '' } });
        return Response.json({ status: { id: '789', article: {
          title: 'A longer story', content: { blocks: [{ text: 'The complete article arrived.' }] }
        } } });
      }
      if (url.startsWith('https://api.fxtwitter.com/')) throw new TypeError('Failed to fetch');
      if (url.startsWith('https://api.vxtwitter.com/')) return Response.json({
        tweetID: '789', text: 'http://x.com/i/article/321', article: { title: 'A longer story', preview_text: 'A preview…' }
      });
      if (url.startsWith('https:')) return new Response('Proxy error', { status: 502 });
      return original(input, options);
    };
  });
  await click('Add');
  await page.locator('input[type=url]').fill('https://x.com/writer/status/789');
  await click('Adapt Into Readable Article');
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /Paste Text/);
  assert.doesNotMatch(await alert.innerText(), /TypeError|Failed to fetch|Proxy error|502/);
  assert.deepEqual(await savedArticles(page), []);
  await page.evaluate(() => { sessionStorage.retry = 'yes'; });
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [doc] = await savedArticles(page);
  assert.equal(doc.paragraphs[0].text, 'The complete article arrived.');
  assert.deepEqual(errors, []);
});

test('Reddit and Hacker News links still get readable articles when individual services fail', async (t) => {
  const { page, view, click, errors } = await reader(t);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://www.reddit.com/') && url.includes('.json?')) throw new TypeError('Network request failed');
      if (url.startsWith('https://hn.algolia.com/')) return Response.json({ title: 'Essay', url: 'https://paper.test/essay' });
      if (url.startsWith('https://r.jina.ai/')) return Response.json({ data: {
        title: 'A story', content: url.endsWith('/essay') ? 'Essay text.' : 'A forum discussion about travel.',
        metadata: { 'og:image': '/travel.jpg' }
      } });
      if (url.startsWith('https://api.microlink.io/')) return new Response('', { status: 429 });
      if (url.endsWith('/travel.jpg')) return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="450"><rect width="900" height="450" fill="red"/></svg>',
        { headers: { 'Content-Type': 'image/svg+xml' } });
      return original(input, options);
    };
  });
  for (const link of ['https://www.reddit.com/r/test/comments/123/story/', 'https://news.ycombinator.com/item?id=99']) {
    await click('Add');
    await page.locator('input[type=url]').fill(link);
    await click('Adapt Into Readable Article');
    await view.waitFor();
    await click('Library');
  }
  const docs = await savedArticles(page);
  assert.deepEqual(docs.map((doc) => doc.paragraphs[0].text).sort(), ['A forum discussion about travel.', 'Essay text.']);
  assert.ok(docs.every((doc) => doc.offline));
  assert.deepEqual(errors, []);
});

test('X thread follows only same-author ancestors, stopping at a cycle', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const makePost = (id, parent, text) => ({
      id, text, replying_to_status: parent, replying_to: 'author', author: { screen_name: 'Author' }
    });
    const head = makePost('3', '2', 'Last post');
    window.fetch = async (input) => {
      sessionStorage.calls = String(Number(sessionStorage.calls || 0) + 1);
      return String(input).includes('/2/thread/') ? Response.json({ status: head, thread: [
        makePost('1', '2', 'First post'), makePost('2', '1', 'Second post'), head, makePost('4', '3', 'Later reply')
      ] }) : Response.json({ tweet: head });
    };
  });
  await click('Add');
  await page.locator('input[type=url]').fill('https://x.com/Author/status/3');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [doc] = await savedArticles(page);
  assert.deepEqual(doc.paragraphs.map((p) => p.text), ['First post', 'Second post', 'Last post']);
  assert.equal(await page.evaluate(() => sessionStorage.calls), '2');
  assert.deepEqual(errors, []);
});

test('web fallback rejects a challenge and resolves lazy picture sources after a redirect', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://r.jina.ai/')) return Response.json({ data: {
        title: 'Just a moment...', content: 'Verify you are human before continuing.'
      } });
      if (url.startsWith('https://api.microlink.io/')) return Response.json({
        statusCode: 403, data: { title: 'Unavailable', article: '<p>Request forbidden</p>' }
      });
      if (url === 'https://paper.test/go') {
        const res = new Response('<article><h1>Coastal route</h1><p>' + 'A trip along the bay. '.repeat(22) +
          '</p><picture><source data-srcset="bay.jpg 320w, bay-full.jpg 1280w">' +
          '<img src="data:image/gif;base64,AA==" alt="The bay"></picture></article>',
          { headers: { 'Content-Type': 'text/html' } });
        Object.defineProperty(res, 'url', { value: 'https://news.test/travel/story' });
        return res;
      }
      if (url === 'https://news.test/travel/bay-full.jpg') return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="blue"/></svg>',
        { headers: { 'Content-Type': 'image/svg+xml' } });
      return original(input, options);
    };
  });
  await click('Add');
  await page.locator('input[type=url]').fill('https://paper.test/go');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [doc] = await savedArticles(page);
  assert.ok(doc.paragraphs.some((p) => p.text.includes('A trip along the bay.')));
  assert.equal(doc.lead, 'https://news.test/travel/bay-full.jpg');
  assert.ok(doc.offline);
  assert.deepEqual(errors, []);
});

test('an X post with a linked story opens while its cover is pending and saves it later', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.fxtwitter.com/')) return Response.json({ tweet: {
        text: 'An essay about the sea https://paper.test/travel'
      } });
      if (url.startsWith('https://api.microlink.io/') && new URL(url).searchParams.get('url') === 'https://paper.test/travel') {
        return Response.json({ data: { image: { url: '/sea.jpg' } } });
      }
      if (url === 'https://paper.test/sea.jpg') {
        await new Promise((resolve) => { window.finishCover = resolve; });
        return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="400"><rect width="900" height="400" fill="blue"/></svg>',
          { headers: { 'Content-Type': 'image/svg+xml' } });
      }
      return original(input, options);
    };
  });
  await click('Add');
  await page.locator('input[type=url]').fill('https://x.com/author/status/22');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  const [before] = await savedArticles(page);
  assert.equal(before.offline, false);
  await page.evaluate(() => window.finishCover());
  await click('Library');
  await page.locator('.latest-item .book-cover img').waitFor();
  const [after] = await savedArticles(page);
  assert.equal(after.offline, true);
  assert.deepEqual(before.paragraphs, after.paragraphs);
  assert.deepEqual(errors, []);
});

test('X article media, retry from stored URLs and recovery when only web metadata is available', async (t) => {
  const { page, click, button, view, errors } = await reader(t);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.fxtwitter.com/')) {
        sessionStorage.calls = String(Number(sessionStorage.calls || 0) + 1);
        return Response.json({
          tweet: {
            article: {
              title: 'Across the hills',
              cover_media: { media_info: { media_url_https: 'https://media.test/hills.jpg' } },
              content: { blocks: [{ text: 'The path climbed steadily through a quiet valley.' }] }
            }
          }
        });
      }
      if (url.startsWith('https://api.microlink.io/')) {
        return Response.json({ data: sessionStorage.found ? { image: { url: '/news.jpg' } } : {} });
      }
      if (url.startsWith('https://r.jina.ai/')) {
        if (sessionStorage.found) return new Response('', { status: 401 });
        return Response.json({ data: { title: 'On foot', content: 'We started before the sun came up.' } });
      }
      if (url === 'https://media.test/hills.jpg' || url === 'https://example.test/news.jpg') {
        if (!sessionStorage.found) return new Response('broken', { headers: { 'Content-Type': 'image/jpeg' } });
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#cf7244';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        return new Response(await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg')));
      }
      return nativeFetch(input, options);
    };
  });
  const base = page.url();
  await page.goto(base + '?add=https://x.com/walker/status/12345');
  await view.waitFor();
  await click('Library');
  const findCover = () => page.getByRole('button', { name: 'Find cover', exact: true });
  await findCover().first().waitFor();
  await click('Add');
  await page.locator('input[type=url]').fill('https://example.test/news');
  await click('Adapt Into Readable Article');
  await view.waitFor();
  await click('Library');
  await page.evaluate(() => { sessionStorage.found = 'yes'; });
  await page.reload();
  const portraits = page.locator('.grid .shelf-item .book-cover img');
  await portraits.nth(1).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.calls), '1', 'retry the saved URL without reimporting X');
  assert.equal(await findCover().count(), 0);
  await page.context().setOffline(true);
  await page.reload();
  await portraits.nth(1).waitFor();
  for (const img of await portraits.all()) {
    const color = await img.evaluate(async (el) => {
      await el.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(el, 0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    });
    assert.ok(color[0] > 190 && color[1] > 100 && color[2] < 80 && color[3] === 255, color.join(','));
  }
  await button('Read On foot').last().click();
  await view.getByText('We started before the sun came up.').first().waitFor();
  assert.deepEqual(errors, []);
});

test('Find cover retries through the worker and a failed refresh keeps the offline photo', async (t) => {
  const { page, click, button, view, errors } = await reader(t);
  await click('Settings');
  await page.getByPlaceholder('https://papyrus-extractor.yourname.workers.dev').fill('https://worker.test');
  // Settings save asynchronously. Importing before the write lands drops the worker
  // and sends the test to the live network, which is slow and flaky in WebKit.
  await page.waitForFunction(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('papyrus-reader-db');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const row = await new Promise((resolve) => {
      const request = db.transaction('meta').objectStore('meta').get('settings');
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return row?.data?.workerUrl === 'https://worker.test';
  });
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://worker.test/?url=')) {
        return Response.json({
          title: 'The harbour',
          html: '<meta property="og:image" content="/pier.jpg">',
          paragraphs: [{ id: 'pier', text: 'There was a fine mist on the pier.' }]
        });
      }
      if (url === 'https://paper.test/pier.jpg' || url.startsWith('https://worker.test/?img=')) {
        const proxy = new URL(url).searchParams.get('img') === 'https://paper.test/pier.jpg';
        const canvas = document.createElement('canvas');
        canvas.width = 360;
        canvas.height = 240;
        if (proxy && sessionStorage.ready === 'yes') {
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 360, 240);
        }
        return new Response(await new Promise((resolve) => canvas.toBlob(resolve)));
      }
      return nativeFetch(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://paper.test/story');
  await view.waitFor();
  await click('Library');
  const findCover = () => page.getByRole('button', { name: 'Find cover', exact: true });
  await findCover().first().waitFor();
  await page.evaluate(() => { sessionStorage.ready = 'yes'; });
  await findCover().first().click();
  const cover = page.locator('.latest-item .book-cover img');
  const saved = await cover.getAttribute('src');
  assert.ok(saved.startsWith('data:image/'), 'accept an opaque black image and reject a transparent one');
  await page.evaluate(() => { sessionStorage.ready = 'no'; });
  await button('Organise The harbour').last().click();
  await click('Refresh cover');
  await page.getByRole('alert').filter({hasText: 'usable cover'}).waitFor();
  await page.context().setOffline(true);
  await page.reload();
  assert.equal(await cover.getAttribute('src'), saved);
  assert.deepEqual(errors, []);
});

test('a rate-limited metadata service leaves Markdown images available for successive imports', async (t) => {
  const { page, click, view, errors } = await reader(t);
  await page.evaluate(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.microlink.io/')) {
        sessionStorage.lookups = String(Number(sessionStorage.lookups || 0) + 1);
        return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
      }
      if (url.startsWith('https://r.jina.ai/')) {
        return Response.json({
          data: {
            title: 'Trees ' + url.slice(-1),
            content: '![Oak](/photos/oak(1).jpg "Oak tree")\n\nAn oak tree marked the end of the path.'
          }
        });
      }
      if (url === 'https://paper.test/photos/oak(1).jpg') {
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="green"/></svg>',
          { headers: { 'Content-Type': 'image/svg+xml' } }
        );
      }
      return nativeFetch(input, options);
    };
  });
  for (const number of [1, 2]) {
    await click('Add');
    await page.locator('input[type=url]').fill('https://paper.test/trees/' + number);
    await click('Adapt Into Readable Article');
    await view.waitFor();
    await click('Library');
    await page.locator('.latest-item .book-cover img').nth(number - 1).waitFor();
  }
  assert.equal(await page.evaluate(() => sessionStorage.lookups), '1');
  assert.deepEqual(errors, []);
});

test('an online-only cover falls back to the public resizer instead of a pattern', async (t) => {
  const { page, view, click, button, errors } = await reader(t);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://r.jina.ai/'))
        return Response.json({ data: { title: 'Blocked photo', content: 'Words on the page. '.repeat(40) } });
      if (url.startsWith('https://api.microlink.io/'))
        return Response.json({ data: { image: { url: 'https://paper.test/hotlink.jpg' } } });
      if (url.startsWith('https://wsrv.nl/')) {
        sessionStorage.proxy = 'yes';
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#3d6b5a"/></svg>',
          { headers: { 'Content-Type': 'image/svg+xml' } }
        );
      }
      // The host blocks hotlinking, so only the resizer can read the photo.
      if (url === 'https://paper.test/hotlink.jpg') return new Response('blocked', { status: 403 });
      return nativeFetch(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://paper.test/blocked');
  await view.waitFor();
  await click('Library');
  const cover = page.locator('.grid .shelf-item .book-cover img').first();
  await cover.waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.proxy), 'yes');
  assert.ok(await cover.getAttribute('src'));
  assert.equal(await button('Find cover').count(), 0);
  assert.deepEqual(errors, []);
});

test('a web article keeps the pictures inside its body, at full size', async (t) => {
  const { page, view, click, errors } = await reader(t);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.microlink.io/')) return Response.json({ data: {} });
      if (url.startsWith('https://r.jina.ai/')) {
        return Response.json({
          data: {
            title: 'Along the wall',
            content:
              'The wall runs east for a mile, past the old gate.\n\n' +
              '![The gate at dusk](https://paper.test/photos/thumb/doors/888px-gate.jpg?utm_source=paper)\n\n' +
              'Beyond it the path turns north and the town falls away.\n\n' +
              '[![Second view](https://paper.test/photos/thumb/rooms/640px-room.jpg)](https://paper.test/file/room)\n\n' +
              'A second paragraph closes the walk.'
          }
        });
      }
      if (url.startsWith('https://paper.test/photos/'))
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="888" height="500"><rect width="888" height="500" fill="#8a7f6d"/></svg>',
          { headers: { 'Content-Type': 'image/svg+xml' } }
        );
      return nativeFetch(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://paper.test/wall');
  await view.waitFor();
  // The images are paragraphs of the article, in reading order, with their captions.
  await page.waitForFunction(() => document.querySelectorAll('.text-viewport figure img').length === 2);
  const figures = view.locator('figure img');
  assert.equal(await figures.count(), 2);
  assert.equal(await figures.nth(0).getAttribute('src'), 'https://paper.test/photos/thumb/doors/888px-gate.jpg');
  assert.equal(await figures.nth(1).getAttribute('src'), 'https://paper.test/photos/thumb/rooms/640px-room.jpg');
  assert.equal(await view.locator('figure').first().locator('figcaption').innerText(), 'The gate at dusk');
  assert.equal(await view.locator('figure').nth(1).locator('figcaption').innerText(), 'Second view');
  assert.deepEqual(errors, []);
});

test('the article photo wins over the site-wide share banner', async (t) => {
  const { page, view, click, errors } = await reader(t);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const image = (width, height, colour) =>
      new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${colour}"/></svg>`,
        { headers: { 'Content-Type': 'image/svg+xml' } }
      );
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://r.jina.ai/')) {
        return Response.json({
          data: {
            title: 'The long walk',
            content:
              'The path begins at the gate.\n\n![The valley](/photos/valley.jpg)\n\nIt climbs for a mile.'
          }
        });
      }
      // A branded 1200x630 share card, the kind most sites declare for social previews.
      if (url.startsWith('https://api.microlink.io/')) {
        return Response.json({ data: { image: { url: 'https://paper.test/share-card.jpg', width: 1200, height: 630 } } });
      }
      if (url === 'https://paper.test/share-card.jpg') return image(1200, 630, '#111111');
      if (url === 'https://paper.test/photos/valley.jpg') return image(900, 600, '#c8a06a');
      return nativeFetch(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://paper.test/walk');
  await view.waitFor();
  await click('Library');
  const cover = page.locator('.latest-item .book-cover img');
  await cover.waitFor();
  // The story's own photo is stored, not the banner.
  assert.ok(
    await cover.evaluate(async (el) => {
      await el.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(el, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return r > 150 && g > 120 && b < 140;
    })
  );
  assert.deepEqual(errors, []);
});

test('a body picture the host blocks still loads through the proxy', async (t) => {
  // WebKit's service worker serves image requests itself, so Playwright cannot
  // stand in for the picture hosts here. Chromium covers the retry chain.
  if (useWebkit) return t.skip('WebKit bypasses request interception for images');
  const { page, view, errors } = await reader(t);
  // The <img> tag loads outside window.fetch, so both hosts are served at the network layer.
  const photo = (colour) => ({
    status: 200,
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="${colour}"/></svg>`
  });
  await page.route('https://paper.test/**', (route) =>
    route.request().url().endsWith('/photos/pier.jpg')
      ? route.fulfill({ status: 403, body: 'blocked' })
      : route.continue()
  );
  await page.route('https://wsrv.nl/**', (route) => route.fulfill(photo('#4a6f8a')));
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://api.microlink.io/')) return Response.json({ data: {} });
      if (url.startsWith('https://r.jina.ai/')) {
        return Response.json({
          data: {
            title: 'Blocked photograph',
            content: 'A line of text.\n\n![The pier](/photos/pier.jpg)\n\nAnother line closes it.'
          }
        });
      }
      return nativeFetch(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://paper.test/pier');
  await view.waitFor();
  await page.waitForFunction(() => {
    const img = document.querySelector('.text-viewport figure img');
    return !!img && img.complete && img.naturalWidth > 0 && img.src.startsWith('https://wsrv.nl/');
  });
  assert.deepEqual(errors, []);
});

test('an unreachable reader service still imports through page metadata', async (t) => {
  const { page, view, click, errors } = await reader(t);
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input);
      if (url.startsWith('https://r.jina.ai/')) throw new TypeError('Failed to fetch');
      if (url.startsWith('https://api.microlink.io/')) {
        return Response.json({
          data: {
            title: 'The old mill',
            article: '<article><h2>A mill by the river</h2><p>' +
              'The wheel had not turned for forty years. '.repeat(12) +
              '</p><img src="/mill.jpg" alt="The mill wheel"></article>'
          }
        });
      }
      if (url === 'https://paper.test/mill.jpg')
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7a6a55"/></svg>',
          { headers: { 'Content-Type': 'image/svg+xml' } }
        );
      return nativeFetch(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://paper.test/mill');
  await view.waitFor();
  await view.getByText('The wheel had not turned for forty years.').first().waitFor();
  assert.equal(await view.locator('figure img').count(), 1);
  assert.deepEqual(errors, []);
});

async function setupTranslation({ page, click }) {
  await click('Settings');
  await page.locator('input[type=password]').fill('test-only');
  await click('Library');
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (String(input) !== 'https://openrouter.ai/api/v1/chat/completions') return original(input, options);
      const body = JSON.parse(options.body);
      const prompt = body.messages[0].content;
      if (!prompt.startsWith('Translate')) {
        const history = JSON.parse(sessionStorage.aiRequests || '[]');
        history.push(body);
        sessionStorage.aiRequests = JSON.stringify(history);
        const content = prompt.includes('Summarize')
          ? JSON.stringify(prompt.includes('in English')
            ? { tldr: 'People are walking along the river in the morning.', bullets: ['The sun rises.'] }
            : { tldr: 'Le village se réveille au bord de la rivière.', bullets: ['Le soleil se lève.', 'Les bateaux arrivent.'] })
          : 'The village is near the river. [¶1]';
        return Response.json({ choices: [{ message: { content } }] });
      }
      const parts = JSON.parse(body.messages[1].content);
      const calls = JSON.parse(sessionStorage.requests || '[]');
      calls.push({ model: body.model, parts, format: body.response_format });
      sessionStorage.requests = JSON.stringify(calls);
      if (sessionStorage.fail === 'second' && calls.length === 2) return new Response('raw upstream text', { status: 429 });
      if (sessionStorage.fail === 'later' && !('0' in parts)) return new Response('slow down', { status: 429 });
      if (sessionStorage.fail === 'incomplete') return Response.json({ choices: [{ message: { content: '{"0":"Incomplete"}' } }] });
      if (sessionStorage.fail === 'hold') await new Promise((resolve) => { window.finishTranslation = resolve; });
      if (sessionStorage.fail === 'wait') {
        await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
      }
      const english = {
        'Le village se réveille au bord de la rivière.': 'The village wakes up by the river.',
        'Le soleil se lève.': 'The sun rises.', 'Les bateaux arrivent.': 'The boats arrive.',
        'La rivière': 'The river', 'Le matin': 'Morning', 'Le vieux pont': 'The old bridge',
        'Le soleil se lève sur la rivière et les oiseaux chantent dans les arbres.':
          'The sun rises over the river and the birds sing in the trees.',
        'Les enfants regardent les bateaux passer sous le pont.': 'The children watch the boats pass under the bridge.'
      };
      const result = Object.fromEntries(Object.entries(parts).map(([key, value]) =>
        [key, body.model === 'test/alternate' ? 'Revised English ' + key : english[value] || 'English ' + key + ' ' + value.slice(-15)]));
      const content = '\x60\x60\x60json\n' + JSON.stringify(result) + '\n\x60\x60\x60';
      return Response.json({ choices: [{ message: { content } }] });
    };
  });
  await page.reload();
}

function requests(page) {
  return page.evaluate(() => JSON.parse(sessionStorage.requests || '[]'));
}

async function pasteArticle({ page, click, view }, title, body) {
  await click('Add');
  await click('Paste Text');
  await page.getByPlaceholder('Title (optional)').fill(title);
  await page.locator('textarea').fill(body);
  await click('Save to Library');
  await view.waitFor();
}

test('model picker filters live rates, saves the selection and keeps a usable list offline', async (t) => {
  const { page, click, button, errors } = await reader(t);
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (String(input) !== 'https://openrouter.ai/api/v1/models') return original(input, options);
      if (!navigator.onLine) throw new TypeError('Offline');
      sessionStorage.catalogOptions = JSON.stringify(options);
      const row = (id, name, prompt, completion) => ({ id, name, pricing: { prompt, completion },
        architecture: { input_modalities: ['text'], output_modalities: ['text'] } });
      return Response.json({ data: [
        row('openrouter/free', 'Free Models Router', '0', '0'),
        row('deepseek/deepseek-v4-flash', 'DeepSeek V4 Flash', '0.00000009', '0.00000018'),
        row('test/other:free', 'Another model', '0', '0'),
        row('test/other:batch', 'Batch service', '0.0000001', '0.000001')
      ] });
    };
  });
  await page.reload();
  await click('Settings');
  await page.locator('input[type=password]').fill('test-only');
  await click('Choose OpenRouter model');
  await page.getByText('OpenRouter · 2 models').waitFor();
  assert.ok(!(await page.evaluate(() => sessionStorage.catalogOptions)).includes('test-only'));
  await click('Free');
  await button(/Another model/).waitFor();
  assert.equal(await button(/DeepSeek/).count(), 0);
  await click('Paid');
  await page.getByLabel('Search models').fill('deepseek');
  assert.equal(await button(/Another model/).count(), 0);
  assert.equal(await button(/Batch service/).count(), 0);
  await page.getByText('$0.09 / $0.18').waitFor();
  await button(/DeepSeek V4 Flash/).click();
  const field = page.getByLabel('Model ID', { exact: true });
  assert.equal(await field.inputValue(), 'deepseek/deepseek-v4-flash');
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await click('Settings');
  assert.equal(await field.inputValue(), 'deepseek/deepseek-v4-flash');
  await click('Choose OpenRouter model');
  await page.getByText(/Saved list/).waitFor();
  await click('Free');
  await button(/Another model/).click();
  assert.equal(await field.inputValue(), 'test/other:free');
  await field.fill('my/manual-choice');
  await click('OpenRouter');
  assert.equal(await field.inputValue(), 'my/manual-choice');
  assert.deepEqual(errors, []);
});

async function downloadArticle(page, click, format) {
  await click('Export ' + format);
  const download = page.waitForEvent('download', { timeout: 12000 });
  await click('Download ' + format);
  const file = await download;
  assert.ok(file.suggestedFilename().endsWith('.' + format.toLowerCase()));
  assert.doesNotMatch(file.suggestedFilename(), /[<>:"/\\|?*]/);
  return readFile(await file.path());
}

test('article downloads reopen offline as safe standalone HTML and a multipage PDF', async (t) => {
  const app = await reader(t);
  const { page, click, errors, upload } = app;
  const line = 'On a clear morning, Zoë left the café and walked along the river to the bridge. ';
  const paragraphs = [line, 'مرحبا بالعالم. هذا اختبار للتصدير.', '<script>window.unwanted = true</script>',
    ...Array.from({length: 54}, (_, i) => line.repeat(3) + i), 'The final paragraph.'];
  await pasteArticle(app, 'Café / River: view?', paragraphs.join('\n\n'));
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await page.getByRole('button', {name: /Read Café/}).last().click();
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  await click('Export article');
  const html = (await downloadArticle(page, click, 'HTML')).toString();
  assert.ok(html.includes('مرحبا بالعالم') && html.includes('The final paragraph.'));
  assert.ok(html.includes('Zoë') && html.includes('&lt;script&gt;'));
  assert.doesNotMatch(html, /<script|<iframe|apiKey|chatHistory/i);
  const tab = await page.context().browser().newPage();
  await tab.setContent(html);
  assert.equal(await tab.locator('article h1').innerText(), 'Café / River: view?');
  assert.equal(await tab.locator('article p.body').count(), paragraphs.length);
  await tab.close();
  await click('Change format');
  const pdf = await downloadArticle(page, click, 'PDF');
  const saved = await PDFDocument.load(pdf);
  assert.equal(saved.getTitle(), 'Café / River: view?');
  assert.ok(saved.getPageCount() >= 4);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const opened = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise;
  const text = async (i) => (await (await opened.getPage(i)).getTextContent()).items.map(item => item.str).join(' ');
  assert.match(await text(1), /Zoë left the café/);
  assert.match(await text(opened.numPages), /The final paragraph/);
  await opened.destroy();
  await click('Close export');
  await click('Library');
  await upload({ name: 'reader.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.locator('[data-pdf-page] canvas').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Export article' }).count(), 0);
  assert.deepEqual(errors, []);
});

test('share sheet receives a bilingual file and cancelled or unsupported shares keep it available', async (t) => {
  const app = await reader(t);
  const { page, click, view, errors } = app;
  await setupTranslation(app);
  await pasteArticle(app, 'La rivière', 'Les enfants regardent les bateaux passer sous le pont.');
  await click('Translate to English');
  await view.getByText('Saved offline').waitFor();
  await click('Bilingual');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { value: ({files}) => files[0] instanceof File });
    Object.defineProperty(navigator, 'share', { value: async ({files}) => {
      window.outfile = files[0];
      if (!window.attempted) {
        window.attempted = true;
        throw new DOMException('Cancelled', 'AbortError');
      }
      throw new DOMException('Blocked', 'NotAllowedError');
    }});
  });
  await click('Export article');
  await click('Export HTML');
  await click('Save to Files');
  const html = await page.evaluate(() => window.outfile.text());
  assert.match(html, /La rivière/);
  assert.match(html, /The children watch the boats/);
  assert.doesNotMatch(html, /test-only|openrouter|apiKey/);
  assert.equal(await page.getByRole('alert').count(), 0);
  await click('Save to Files');
  await page.getByRole('alert').filter({ hasText: 'Sharing is unavailable' }).waitFor();
  await page.getByRole('button', { name: 'Download HTML' }).waitFor();
  assert.deepEqual(errors, []);
});

test('article translation detects French locally and keeps the original, caption and all three modes offline', async (t) => {
  const app = await reader(t);
  const { page, view, click, button, errors } = app;
  await setupTranslation(app);
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (String(input).startsWith('https://api.fxtwitter.com/')) {
        return Response.json({ tweet: { article: {
          title: 'La rivière',
          media_entities: [{ media_id: '11', media_info: { original_img_url: 'https://media.test/bridge.jpg' } }],
          content: {
            blocks: [
              { type: 'header-one', text: 'Le matin' },
              { text: 'Le soleil se lève sur la rivière et les oiseaux chantent dans les arbres.' },
              { type: 'atomic', text: ' ', entityRanges: [{ key: 1 }] },
              { type: 'blockquote', text: 'Les enfants regardent les bateaux passer sous le pont.' }
            ],
            entityMap: [{ key: '1', value: { data: { mediaItems: [{ mediaId: '11', altText: 'Le vieux pont' }] } } }]
          }
        } } });
      }
      if (String(input).startsWith('https://media.test/')) return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="#82a498"/></svg>',
        { headers: { 'Content-Type': 'image/svg+xml' } });
      return original(input, options);
    };
  });
  await page.goto(page.url() + '?add=https://x.com/riviere/status/543');
  await view.getByText('French', { exact: true }).waitFor();
  assert.equal((await requests(page)).length, 0);
  const [original] = await savedArticles(page);
  await click('Translate to English');
  await view.getByText('Saved offline').waitFor();
  const [call] = await requests(page);
  assert.equal(call.model, 'google/gemma-4-31b-it:free');
  assert.equal(call.format.type, 'json_object');
  assert.equal(Object.keys(call.parts).length, 5);
  assert.doesNotMatch(JSON.stringify(call.parts), /https:|apiKey/);
  assert.equal(await view.locator('h1').innerText(), 'The river');
  assert.equal(await view.locator('figcaption').innerText(), 'The old bridge');
  assert.equal(await view.locator('[data-paragraph="3"] [data-text]').innerText(), 'The children watch the boats pass under the bridge.');
  assert.equal(await button('Translated').getAttribute('aria-pressed'), 'true');
  await click('Original');
  assert.equal(await view.locator('h1').innerText(), 'La rivière');
  await click('Bilingual');
  assert.match(await view.locator('[data-paragraph="1"] [data-text]').innerText(), /Le soleil.*\s+The sun/);
  assert.equal(await view.locator('figure').count(), 1);
  assert.deepEqual((await savedArticles(page))[0], original);
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  await click('Export article');
  const html = (await downloadArticle(page, click, 'HTML')).toString();
  assert.match(html, /<figcaption>Le vieux pont\s+The old bridge<\/figcaption>/);
  assert.match(html, /<img src="data:image\/jpeg;base64,/);
  assert.match(html, /href="https:\/\/x.com\/riviere\/status\/543"/);
  assert.doesNotMatch(html, /src="https:|test-only/);
  await click('Change format');
  const pdf = await PDFDocument.load(await downloadArticle(page, click, 'PDF'));
  assert.ok(pdf.getPages().some(p => p.node.Resources().toString().includes('Image-')));
  await click('Close export');
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await button('Read The river').last().click();
  await view.getByText('Saved offline').waitFor();
  assert.equal(await button('Bilingual').getAttribute('aria-pressed'), 'true');
  await click('Translated');
  assert.equal(await view.locator('h1').innerText(), 'The river');
  await click('Original');
  assert.equal(await view.locator('figcaption').innerText(), 'Le vieux pont');
  assert.equal((await requests(page)).length, 1);
  assert.deepEqual(errors, []);
});

test('translation resumes after a rate limit, keeps long paragraphs and switches languages mid-page', async (t) => {
  const app = await reader(t);
  const { page, view, click, button, errors, settle, position } = app;
  await setupTranslation(app);
  await page.evaluate(() => { sessionStorage.fail = 'second'; });
  const long = 'Este es un artículo en español sobre la historia de las ciudades. '.repeat(100) + 'FINAL.';
  const more = Array.from({ length: 45 }, (_, i) => 'Por la mañana caminamos por las calles de Madrid. Número ' + i);
  await pasteArticle(app, 'Madrid', [long, ...more].join('\n\n'));
  await view.getByText('Spanish', { exact: true }).waitFor();
  await click('Translate to English');
  await page.getByRole('alert').filter({ hasText: 'request limit' }).waitFor();
  assert.equal((await requests(page)).length, 2);
  await click('Library');
  await page.reload();
  await button('Read English 0 Madrid').last().click();
  await click('Resume translation');
  await view.getByText('Saved offline').waitFor();
  const calls = await requests(page);
  assert.deepEqual(calls[1].parts, calls[2].parts);
  const all = Object.assign({}, ...calls.map((call) => call.parts));
  assert.equal(Object.values(all).join(' ').replace(/\s/g, ''), ['Madrid', long, ...more].join('').replace(/\s/g, ''));
  assert.match(await view.locator('[data-paragraph="0"] [data-text]').innerText(), /FINAL\./);
  await click('Bilingual');
  await view.evaluate((el) => { el.scrollTop = el.querySelector('[data-paragraph="20"]').offsetTop; });
  await settle();
  await click('Switch to pages');
  await settle();
  assert.ok((await position()).page > 1);
  await click('Next page');
  await click('Article translation');
  const sheet = page.getByRole('dialog', { name: 'Article translation' });
  await sheet.getByRole('button', { name: 'Original', exact: true }).click();
  await settle();
  assert.ok((await position()).page > 1);
  assert.equal(await view.locator('[data-paragraph="0"] [data-text]').textContent(), long);
  assert.equal((await requests(page)).length, calls.length);
  assert.deepEqual(errors, []);
});

test('translation handles missing keys, cancellation and malformed replies without damaging the source', async (t) => {
  const app = await reader(t);
  const { page, click, view, button, errors } = app;
  await pasteArticle(app, 'العالم', 'مرحبا بالعالم. هذه مقالة باللغة العربية عن الثقافة والفنون والموسيقى في العالم.');
  await view.getByText('Arabic', { exact: true }).waitFor();
  await click('Translate to English');
  await page.getByRole('alert').filter({ hasText: 'API key' }).waitFor();
  await click('Library');
  await setupTranslation(app);
  await button('Read العالم').last().click();
  await page.evaluate(() => { sessionStorage.fail = 'wait'; });
  await click('Translate to English');
  await click('Pause translation');
  await page.evaluate(() => { sessionStorage.fail = 'incomplete'; });
  await click('Translate to English');
  await page.getByRole('alert').filter({ hasText: 'incomplete' }).waitFor();
  assert.equal(await view.locator('h1').innerText(), 'العالم');
  await page.evaluate(() => { delete sessionStorage.fail; });
  await click('Try again');
  await view.getByText('Saved offline').waitFor();
  assert.equal((await requests(page)).length, 3);
  await click('Library');
  await pasteArticle(app, 'A walk', 'The path climbed steadily through a quiet valley. The morning was sunny and warm.');
  assert.equal(await button('Translate to English').count(), 0);
  await click('Article translation');
  await page.getByRole('dialog').getByRole('button', { name: 'Translate to English' }).waitFor();
  assert.equal((await requests(page)).length, 3);
  assert.deepEqual(errors, []);
});

test('replacing a translation keeps the old version until the entire new model result is saved', async (t) => {
  const app = await reader(t);
  const { page, view, click, button, errors } = app;
  await setupTranslation(app);
  const text = Array.from({ length: 40 }, (_, i) => 'Le soleil se lève sur la rivière. Les bateaux arrivent au village. ' + i);
  await pasteArticle(app, 'La rivière', text.join('\n\n'));
  await click('Translate to English');
  await view.getByText('Saved offline').waitFor();
  const initial = await requests(page);
  assert.equal(initial.length, 2);
  await click('Bilingual');
  await click('Translation options');
  const dialog = page.getByRole('dialog', { name: 'Article translation' });
  const field = dialog.getByLabel('OpenRouter model ID');
  await field.fill('test/alternate');
  await page.evaluate(() => { sessionStorage.fail = 'later'; });
  await click('Replace translation');
  await dialog.getByRole('alert').filter({ hasText: 'request limit' }).waitFor();
  await click('Close translation');
  const title = view.locator('h1');
  assert.match(await title.innerText(), /La rivière\s+The river/);
  assert.doesNotMatch(await view.innerText(), /Revised English/);
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await button('Read The river').last().click();
  await view.getByText('Replacement paused').waitFor();
  assert.match(await title.innerText(), /La rivière\s+The river/);
  await click('Article translation');
  assert.equal(await field.inputValue(), 'test/alternate');
  await click('Resume replacement');
  await dialog.getByRole('alert').filter({ hasText: 'Reconnect' }).waitFor();
  assert.equal((await requests(page)).length, 4);
  await page.context().setOffline(false);
  await page.evaluate(() => { delete sessionStorage.fail; });
  await click('Resume replacement');
  await dialog.getByText('Saved with test/alternate').waitFor();
  await click('Close translation');
  const calls = await requests(page);
  assert.deepEqual(calls.slice(2).map((call) => call.parts), [initial[0].parts, initial[1].parts, initial[1].parts]);
  assert.ok(calls.slice(2).every((call) => call.model === 'test/alternate'));
  assert.match(await title.innerText(), /La rivière\s+Revised English 0/);
  assert.equal(await button('Bilingual').getAttribute('aria-pressed'), 'true');
  await click('Translated');
  assert.equal(await view.locator('[data-paragraph="39"] [data-text]').innerText(), 'Revised English 40');
  await button('Summary').last().click();
  await page.getByText('People are walking along the river in the morning.').waitFor();
  const [summary] = await page.evaluate(() => JSON.parse(sessionStorage.aiRequests));
  assert.equal(summary.model, initial[0].model);
  assert.match(summary.messages[0].content, /in English/);
  await click('Keep reading');
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await button('Read Revised English 0').last().click();
  await title.getByText('Revised English 0').waitFor();
  await click('Original');
  assert.equal(await view.locator('[data-paragraph="39"] [data-text]').innerText(), text[39]);
  assert.equal((await requests(page)).length, 5);
  assert.deepEqual(errors, []);
});

test('an interrupted replacement can be paused or discarded without losing the saved translation', async (t) => {
  const app = await reader(t);
  const { page, view, click, errors } = app;
  await setupTranslation(app);
  const text = Array.from({ length: 37 }, (_, i) => 'Les enfants jouent au bord du fleuve. ' + i);
  await pasteArticle(app, 'La rivière', text.join('\n\n'));
  await click('Translate to English');
  await view.getByText('Saved offline').waitFor();
  await click('Article translation');
  const dialog = page.getByRole('dialog', { name: 'Article translation' });
  await page.evaluate(() => { sessionStorage.fail = 'wait'; });
  await click('Replace translation');
  await click('Pause translation');
  await page.evaluate(() => { sessionStorage.fail = 'incomplete'; });
  await click('Replace translation');
  await dialog.getByRole('alert').filter({ hasText: 'incomplete' }).waitFor();
  await page.evaluate(() => { sessionStorage.fail = 'later'; });
  await click('Replace translation');
  await dialog.getByRole('alert').filter({ hasText: 'request limit' }).waitFor();
  await click('Discard draft');
  await dialog.getByRole('button', { name: 'Replace translation' }).waitFor();
  await click('Close translation');
  assert.equal(await view.locator('h1').innerText(), 'The river');
  assert.equal(await view.getByRole('alert').count(), 0);
  assert.deepEqual(errors, []);
});

test('translate the saved summary alone and continue a separate follow-up chat offline and after a reload', async (t) => {
  const app = await reader(t);
  const { page, click, button, errors } = app;
  await setupTranslation(app);
  const source = 'La lumière du matin éclaire le village. Les bateaux arrivent au bord de la rivière.';
  const original = 'Le village se réveille au bord de la rivière.';
  const translated = 'The village wakes up by the river.';
  const summary = page.getByRole('dialog', { name: 'Summary' });
  const otherCalls = () => page.evaluate(() => JSON.parse(sessionStorage.aiRequests));
  await pasteArticle(app, 'La rivière', source);
  await button('Summary').last().click();
  await summary.getByText(original).waitFor();
  await click('Keep reading');
  await click('Library');
  await page.reload();
  await click('Summary');
  await summary.getByText(original).waitFor();
  assert.equal((await requests(page)).length, 0);
  await page.evaluate(() => { sessionStorage.fail = 'incomplete'; });
  await click('Translate summary to English');
  await summary.getByRole('alert').filter({ hasText: 'incomplete' }).waitFor();
  await summary.getByText('Les bateaux arrivent.').waitFor();
  await page.evaluate(() => { sessionStorage.fail = 'hold'; });
  await click('Retry translation');
  await page.waitForFunction(() => !!window.finishTranslation);
  await click('Close summary');
  await button('Summary').last().click();
  await summary.getByText('Translating…').waitFor();
  await page.evaluate(() => window.finishTranslation());
  await summary.getByText(translated).waitFor();
  await summary.getByText('The boats arrive.').waitFor();
  const calls = await requests(page);
  assert.equal(calls.length, 2);
  assert.deepEqual(Object.values(calls[1].parts), [original, 'Le soleil se lève.', 'Les bateaux arrivent.']);
  assert.equal((await otherCalls()).length, 1);
  await summary.getByRole('button', { name: 'Original' }).click();
  await summary.getByText(original).waitFor();
  await click('English');
  await summary.getByText(translated).waitFor();
  await click('Ask a follow-up');
  const input = page.getByPlaceholder('Ask about this summary…');
  await input.fill('Where is the village?');
  await click('Send question');
  await button('Open ¶1').waitFor();
  await click('Close Ask');
  await summary.getByText(translated).waitFor();
  await click('Keep reading');
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await click('Summary');
  await summary.getByText(translated).waitFor();
  await click('Ask a follow-up');
  await page.getByText('Where is the village?').waitFor();
  await button('Open ¶1').waitFor();
  assert.equal((await requests(page)).length, 2);
  assert.equal((await otherCalls()).length, 2);
  await page.context().setOffline(false);
  await input.fill('How can we tell?');
  await input.press('Enter');
  await button('Open ¶1').nth(1).waitFor();
  const [, first, followUp] = await otherCalls();
  assert.ok(first.messages[1].content.includes(translated));
  assert.ok(first.messages[1].content.includes('The boats arrive.'));
  assert.ok(first.messages[1].content.includes(source));
  assert.ok(followUp.messages.some((m) => m.content === 'Where is the village?'));
  assert.ok(followUp.messages.some((m) => m.content.includes('The village is near the river.')));
  await click('New chat');
  await page.getByPlaceholder('Ask about this article…').fill('Unrelated question');
  await click('Send question');
  await button('Open ¶1').waitFor();
  const separate = JSON.stringify((await otherCalls()).at(-1));
  assert.ok(!separate.includes(translated) && !separate.includes('Where is the village?'));
  await click('Close Ask');
  await click('Ask a follow-up');
  await button('Open ¶1').first().click();
  assert.equal(await summary.count(), 0);
  await click('Library');
  await click('Notebook');
  await click('Chats');
  await page.getByText('Summary · La rivière', { exact: true }).click();
  await page.getByText('How can we tell?').waitFor();
  await page.getByText(translated).waitFor();
  assert.deepEqual(errors, []);
});

test('summary retry and cache, independent notes, highlights and threads survive reload', async (t) => {
  const { page, click, button, view, errors } = await reader(t);
  await click('Add');
  await click('Paste Text');
  await page.getByPlaceholder('Title (optional)').fill('The coast');
  await page
    .locator('textarea')
    .fill('First light over the bay. The ferry whistled as it left the pier.\n\n'.repeat(32));
  await click('Save to Library');
  await view.waitFor();
  await click('Library');
  await inDb(page, 'legacy');
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (String(input) !== 'https://provider.test/ask') return nativeFetch(input, options);
      const messages = JSON.parse(options.body).messages;
      let content;
      if (messages[0].content.includes('Summarize')) {
        sessionStorage.summaries = String(Number(sessionStorage.summaries || 0) + 1);
        content =
          sessionStorage.summaries === '1'
            ? '   '
            : JSON.stringify({ tldr: 'Ferry at dawn', bullets: ['First light'] });
      } else {
        sessionStorage.chats = JSON.stringify([...JSON.parse(sessionStorage.chats || '[]'), messages]);
        content = 'Fresh answer [¶6]';
      }
      return Response.json({ choices: [{ message: { content } }] });
    };
  });
  const summaries = () => page.evaluate(() => Number(sessionStorage.summaries));
  await page.reload();
  await click('Summary');
  await page.getByRole('alert').filter({ hasText: 'empty response' }).waitFor();
  await click('Try again');
  const summary = page.getByRole('dialog', { name: 'Summary' });
  await summary.getByText('Ferry at dawn').waitFor();
  await click('Close summary');
  await button('Summary').last().click();
  await summary.getByText('Ferry at dawn').waitFor();
  await click('Keep reading');
  await page.locator('[data-hero]').getByText('Summary', { exact: true }).click();
  await summary.getByText('Ferry at dawn').waitFor();
  await click('Keep reading');
  assert.equal(await summaries(), 2);
  await click('Library');
  await click('Notebook');
  await click('New note');
  await page.getByLabel('Title', { exact: true }).fill('A thought');
  await page.locator('textarea').fill('Personal observations');
  await click('Save note');
  await page.getByText('Personal observations').waitFor();
  await click('Highlights');
  await click('Add note');
  await page.locator('textarea').fill('Referenced thought');
  await click('Save note');
  await click('Notes');
  await page.getByText('Referenced thought').waitFor();
  await click('Open ¶6');
  await view.waitFor();
  await click('Library');
  await click('Chats');
  await page.getByText('Earlier question', { exact: true }).click();
  await page.getByText('Earlier answer').waitFor();
  const ask = page.getByPlaceholder('Ask about this article…');
  await ask.fill('Continue the discussion');
  await ask.press('Enter');
  await button('Open ¶6').waitFor();
  await click('New chat');
  await ask.fill('A separate question');
  await ask.press('Enter');
  await button('Open ¶6').waitFor();
  const chats = await page.evaluate(() => JSON.parse(sessionStorage.chats));
  assert.equal(chats.length, 2);
  assert.ok(JSON.stringify(chats[0]).includes('Earlier answer'));
  assert.ok(!JSON.stringify(chats[1]).includes('Earlier answer'));
  assert.ok(!JSON.stringify(chats).includes('Personal observations'));
  await click('Close Ask');
  await click('Library');
  await click('Options for A separate question');
  await click('Rename chat');
  await page.getByLabel('Chat name').fill('Dawn');
  await click('Save');
  await click('Options for Dawn');
  await click('Pin chat');
  await page.getByText('Pinned', { exact: true }).waitFor();
  await page.reload();
  await click('Summary');
  await summary.getByText('Ferry at dawn').waitFor();
  await click('Keep reading');
  assert.equal(await summaries(), 2);
  await click('Library');
  await click('Notebook');
  await page.getByText('Personal observations').waitFor();
  await page.getByText('Referenced thought').waitFor();
  await click('Chats');
  await page.getByPlaceholder('Search chats and messages').fill('separate question');
  await page.getByText('Dawn', { exact: true }).waitFor();
  await click('Options for Dawn');
  await click('Delete chat');
  await click('Confirm deletion');
  await page.getByText('No matching chats.').waitFor();
  await page.getByPlaceholder('Search chats and messages').fill('');
  await page.getByText('Earlier question', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

async function mockSpeech(page) {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(1, 24000, 64);
  const pcm = Int16Array.from({ length: 48000 }, (_, i) => Math.sin(i / 25) * 500);
  const bytes = Buffer.concat([Buffer.from(encoder.encodeBuffer(pcm)), Buffer.from(encoder.flush())]);
  await page.addInitScript((base64) => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (String(input) !== 'https://openrouter.ai/api/v1/audio/speech') return original(input, options);
      if (options.headers.Authorization !== 'Bearer test-only') return new Response('', { status: 401 });
      const list = JSON.parse(sessionStorage.speech || '[]');
      list.push(JSON.parse(options.body));
      sessionStorage.speech = JSON.stringify(list);
      if (list.length === 2 && sessionStorage.interrupt) return new Response('rate limited', { status: 429 });
      if (sessionStorage.badAudio) return new Response('not an MP3');
      return new Response(
        Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
        { headers: { 'Content-Type': 'audio/mpeg' } }
      );
    };
  }, bytes.toString('base64'));
}
test('narration separates original and translated text, resumes interrupted downloads and plays continuous offline MP3', async (t) => {
  const app = await reader(t);
  const { page, click, view, button, errors } = app;
  await mockSpeech(page);
  await setupTranslation(app);
  const french = [
    'Le soleil se lève sur la rivière et les oiseaux chantent dans les arbres.',
    'Les enfants regardent les bateaux passer sous le pont.'
  ];
  await pasteArticle(app, 'La rivière', french.join('\n\n'));
  await click('Translate to English');
  await view.getByText('Saved offline').waitFor();
  await click('Bilingual');
  await click('Listen');
  const dialog = page.getByRole('dialog', { name: 'Listen' });
  const calls = () => page.evaluate(() => JSON.parse(sessionStorage.speech));
  await dialog.getByLabel('Narration engine').selectOption('kokoro');
  assert.equal(await dialog.getByLabel('Voice language').inputValue(), 'fr');
  await page.evaluate(() => {
    sessionStorage.interrupt = 'yes';
  });
  await click('Download audio');
  await dialog.getByText(/rate limit reached/).waitFor();
  await click('Resume download');
  await button('Save MP3 to Files').waitFor();
  const original = await calls();
  assert.deepEqual(
    original.map((o) => o.input),
    [french[0], french[1], french[1]]
  );
  assert.ok(
    original.every(
      (o) => o.voice === 'ff_siwis' && o.model === 'hexgrad/kokoro-82m' && o.response_format === 'mp3'
    )
  );
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', {
      value: async ({ files }) => {
        window.saved = files[0];
      }
    });
  });
  await click('Save MP3 to Files');
  await page.waitForFunction(() => window.saved?.size > 30000);
  assert.match(await page.evaluate(() => window.saved.name), /\.mp3$/);
  await dialog.getByLabel('Audio source').selectOption('translated');
  assert.equal(await dialog.getByLabel('Voice language').inputValue(), 'en');
  await click('Download audio');
  await button('Save MP3 to Files').waitFor();
  assert.deepEqual(
    (await calls()).slice(3).map((o) => o.input),
    [
      'The sun rises over the river and the birds sing in the trees.',
      'The children watch the boats pass under the bridge.'
    ]
  );
  await click('Minimize');
  await click('Close audio');
  await click('Library');
  await page.context().setOffline(true);
  await page.reload();
  await button('Read The river').last().click();
  await click('Listen');
  await page.evaluate(() => {
    const media = navigator.mediaSession;
    if (!media) return;
    window.remoteActions = {};
    const register = media.setActionHandler.bind(media);
    media.setActionHandler = (name, fn) => {
      window.remoteActions[name] = fn;
      register(name, fn);
    };
  });
  await click('Play full recording');
  const audio = page.locator('audio[aria-label="Papyrus recording"]');
  await page.waitForFunction(
    () => document.querySelector('audio')?.currentTime > 0.05 || document.querySelector('audio')?.error
  );
  if (
    useWebkit &&
    process.platform === 'win32' &&
    (await audio.evaluate((a) => a.error?.code === 4 && !window.AudioContext))
  ) {
    // Playwright's Windows WebKit port reports MP3 support but lacks a decoder.
    // Verify the complete joined file and the Files fallback independently.
    t.diagnostic('Windows WebKit has no MP3 decoder. Checking offline bytes and export instead.');
    assert.ok(await audio.evaluate(async (a) => (await (await fetch(a.src)).blob()).size > 30000));
    await dialog.getByText(/Playback failed/).waitFor();
    assert.equal((await calls()).length, 5);
    assert.deepEqual(errors, []);
    return;
  }
  assert.ok(await audio.evaluate((a) => a.duration > 4 && a.duration < 5 && a.src.startsWith('blob:')));
  await click('Pause audio');
  await dialog.getByLabel('Playback speed').selectOption('1.5');
  await page.waitForFunction(() => document.querySelector('audio')?.playbackRate === 1.5);
  if (await page.evaluate(() => !!window.remoteActions)) {
    assert.equal(await page.evaluate(() => navigator.mediaSession.metadata.title), 'La rivière');
    await page.evaluate(() => window.remoteActions.seekto({ seekTime: 1.25 }));
    await page.waitForFunction(() => Math.abs(document.querySelector('audio').currentTime - 1.25) < 0.1);
    await click('Stop audio');
    await click('Play full recording');
    await page.waitForFunction(() => document.querySelector('audio').currentTime >= 1.2);
    await page.evaluate(() => window.remoteActions.pause());
    await button('Play audio').waitFor();
    assert.ok(await audio.evaluate((a) => a.currentTime >= 1.2 && a.currentTime < 3));
  }
  assert.equal((await calls()).length, 5);
  assert.deepEqual(errors, []);
});
test('summary narration sends only the selected summary and keeps per-language voices', async (t) => {
  const app = await reader(t);
  const { page, click, button, errors } = app;
  await mockSpeech(page);
  await setupTranslation(app);
  await pasteArticle(app, 'La rivière', 'Les enfants regardent les bateaux passer sous le pont.');
  await button('Summary').last().click();
  await click('Translate summary to English');
  await page.getByText('The boats arrive.').waitFor();
  await click('Listen to summary');
  const source = page.getByLabel('Audio source');
  assert.equal(await source.inputValue(), 'summary-en');
  await page.getByLabel('Narration engine').selectOption('kokoro');
  await page.getByLabel('Narration voice').selectOption('bf_emma');
  await click('Download audio');
  await button('Save MP3 to Files').waitFor();
  const request = await page.evaluate(() => JSON.parse(sessionStorage.speech)[0]);
  assert.equal(request.voice, 'bf_emma');
  assert.equal(request.input, 'The village wakes up by the river.\nThe sun rises.\nThe boats arrive.');
  await source.selectOption('summary');
  assert.equal(await page.getByLabel('Narration voice').inputValue(), 'ff_siwis');
  await source.selectOption('summary-en');
  assert.equal(await page.getByLabel('Narration voice').inputValue(), 'bf_emma');
  assert.deepEqual(errors, []);
});
test('book narration saves a selected chapter and can delete it without touching the book', async (t) => {
  const app = await reader(t);
  const { page, click, button, upload, errors } = app;
  await mockSpeech(page);
  await setupTranslation(app);
  await upload(await sampleBook());
  await click('Listen options');
  await page.getByLabel('Start reading at').selectOption('1');
  await page.getByLabel('Narration engine').selectOption('kokoro');
  await click('Download audio');
  await button('Save MP3 to Files').waitFor();
  const text = await page.evaluate(() =>
    JSON.parse(sessionStorage.speech)
      .map((o) => o.input)
      .join(' ')
  );
  assert.match(text, /lighthouse/);
  assert.doesNotMatch(text, /Passage/);
  await page.getByText(/Saved recordings/).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('dialog', { name: 'Listen' }).getByRole('button', { name: 'Delete' }).click();
  await button('Download audio').waitFor();
  await click('Done');
  await click('Library');
  await button('Read The Far Shore').last().waitFor();
  assert.deepEqual(errors, []);
});
test('Mandarin narration detects Chinese and rejects invalid audio without caching it', async (t) => {
  const app = await reader(t);
  const { page, click, button, errors } = app;
  await mockSpeech(page);
  await setupTranslation(app);
  await pasteArticle(app, '春天', '今天的天气真不错，我们一起去公园散步吧。');
  await click('Listen options');
  await page.getByLabel('Narration engine').selectOption('kokoro');
  assert.equal(await page.getByLabel('Voice language').inputValue(), 'zh');
  await page.evaluate(() => {
    sessionStorage.badAudio = 'yes';
  });
  await click('Download audio');
  await page.getByText(/invalid MP3/).waitFor();
  assert.equal(await button('Save MP3 to Files').count(), 0);
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.speech)[0].voice), 'zf_xiaobei');
  await page.evaluate(() => {
    delete sessionStorage.badAudio;
  });
  await click('Listen now');
  await button('Save MP3 to Files').waitFor();
  await click('Minimize');
  await click('Close audio');
  assert.deepEqual(errors, []);
});
