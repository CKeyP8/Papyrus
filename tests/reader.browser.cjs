// Run after npm run build, with Google Chrome and playwright-core available.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { chromium } = require('playwright-core');

async function sampleBook() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file(
    'META-INF/container.xml',
    '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'
  );
  zip.file(
    'book.opf',
    `<package>
    <metadata><title>The Far Shore</title><creator>Mara Ellis</creator></metadata>
    <manifest><item id="a" href="a.html"/><item id="b" href="b.html"/></manifest>
    <spine><itemref idref="a"/><itemref idref="b"/></spine>
  </package>`
  );
  const line = 'The lighthouse was still burning when I stepped out onto the quay. ';
  const paragraphs = Array.from(
    { length: 30 },
    (_, i) => `<p>Passage ${i}. ${line.repeat(i === 3 ? 80 : 5)}</p>`
  );
  zip.file('a.html', '<body><h1>The crossing</h1>' + paragraphs.join('') + '</body>');
  zip.file('b.html', '<body><h1>The headland</h1><p>' + line.repeat(30) + '</p></body>');
  return {
    name: 'sample.epub',
    mimeType: 'application/epub+zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  };
}

async function reader(t) {
  const { preview } = await import('vite');
  const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const button = (name) =>
    page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
  const click = (name) => button(name).click();
  const view = page.locator('.text-viewport');
  const slider = page.locator('.reading-progress');
  const offset = () => view.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  const position = () =>
    slider.evaluate((el) => ({
      page: Number(el.dataset.page),
      total: Number(el.dataset.pages),
      progress: Number(el.value)
    }));
  const contents = () => page.getByTitle('Contents, Bookmarks & Notes').click();
  async function upload(book) {
    await click('Add');
    await click('iPhone Files');
    await page.locator('input[type=file]').setInputFiles(book);
    await view.waitFor();
  }
  return { page, view, slider, position, button, click, offset, contents, upload, errors };
}

test('whole-book pagination, touch, chapter boundaries, offline resume and long scroll', async (t) => {
  const { page, view, slider, position, click, offset, upload, contents, errors } = await reader(t);
  const touch = await page.context().newCDPSession(page);
  async function swipe(from, to, dy = 0) {
    const send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    await send('touchStart', [{ x: from, y: 320 }]);
    await send('touchMove', [{ x: to, y: 320 + dy }]);
    await send('touchEnd', []);
    await page.waitForTimeout(100);
  }
  const resume = async () => {
    await page.getByText('Continue Reading', { exact: true }).click();
    await view.waitFor();
  };
  await upload(await sampleBook());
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
  const coords = await offset();
  assert.ok(coords[0] > 0);
  await click('Library');
  await resume();
  assert.deepEqual(await offset(), coords);
  await page.context().setOffline(true);
  await page.reload();
  await resume();
  assert.deepEqual(await position(), third);
  assert.deepEqual(await offset(), coords);
  await contents();
  await page.locator('.anim-sheet').getByText('The headland', { exact: true }).click();
  const second = await position();
  assert.ok(second.page > third.page && second.page <= start.total);
  await swipe(55, 307);
  const lastInFirst = await position();
  assert.equal(lastInFirst.page, second.page - 1);
  assert.ok(lastInFirst.progress < second.progress);
  await swipe(307, 55);
  assert.deepEqual(await position(), second);
  await slider.press('End');
  assert.deepEqual(await position(), { page: start.total, total: start.total, progress: 10001 });
  await slider.press('Home');
  assert.deepEqual(await position(), start);
  await click('Switch to long scroll');
  await view.evaluate((el) => (el.scrollTop = 2117));
  await click('Library');
  await resume();
  assert.deepEqual(await offset(), [0, 2117]);
  const firstScroll = await position();
  await view.evaluate((el) => {
    el.scrollTop = 4111;
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.reload();
  await resume();
  assert.deepEqual(await offset(), [0, 4111]);
  const nextScroll = await position();
  assert.ok(nextScroll.progress > firstScroll.progress);
  await page.getByTitle('Themes & Typography').click();
  await click('Pages');
  assert.ok((await position()).page > 1);
  assert.ok(Math.abs((await position()).progress - nextScroll.progress) < 5);
  await click('Switch to long scroll');
  assert.deepEqual(await offset(), [0, 4111]);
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
    `<package xmlns="http://www.idpf.org/2007/opf" version="${v}.0"><metadata><title>Walking home</title><creator>Arlo Reed</creator><meta name="cover" content="c"/></metadata><manifest>
 <item id="c" href="wide.svg" media-type="image/svg+xml"/>
 <item id="t" href="toc/index.${v === 3 ? 'xhtml' : 'ncx'}" ${v === 3 ? 'properties="nav" media-type="application/xhtml+xml"' : 'media-type="application/x-dtbncx+xml"'}/>
 <item id="a" href="one%20file.xhtml"/><item id="b" href="second.xhtml"/><item id="d" href="end.xhtml"/>
 </manifest><spine toc="t"><itemref idref="a"/><itemref idref="b"/><itemref idref="d"/></spine></package>`
  );
  z.file(
    'OPS/wide.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#4178df"/><circle cx="400" cy="225" r="180" fill="gold"/></svg>'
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
                '<navPoint><navLabel><text>' +
                t +
                '</text></navLabel><content src="../' +
                u +
                '"/></navPoint>'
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
  const { page, view, click, offset, contents, upload, errors } = await reader(t);
  for (const version of [2, 3]) {
    await upload(await splitBook(version));
    assert.deepEqual(await view.locator('h2').allTextContents(), ['Rain', 'Light', 'Green']);
    assert.equal(await view.locator('[data-chapter="1"] p').count(), 11);
    await contents();
    await page.locator('.anim-sheet').getByText('Green', { exact: true }).click();
    assert.ok((await offset())[0] > 0);
    await click('Switch to long scroll');
    await contents();
    await page.locator('.anim-sheet').getByText('Light', { exact: true }).click();
    const heading = await view.locator('section[data-chapter="1"] header').boundingBox();
    assert.ok(Math.abs(heading.y - (await view.boundingBox()).y) < 2);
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
    assert.ok(sizes.length > 1 && sizes.every((row) => row.count === 1 && row.fit === 'contain'));
  }
  assert.deepEqual(errors, []);
});

test('collections, favourites, changing an article format and organising a book from Contents', async (t) => {
  const { page, button, click, offset, upload, contents, view, errors } = await reader(t);
  const name = page.getByRole('textbox', { name: 'Collection name' });
  const dialog = page.getByRole('dialog');
  const choose = (label) => dialog.getByText(label, { exact: true }).click();
  const book = 'The Far Shore';
  const article = 'An evening walk';
  const favourite = 'Favourite ' + book;
  await upload(await sampleBook());
  await click('Next page');
  const coords = await offset();
  await contents();
  await click(favourite);
  await click('Organise ' + book);
  await click('New collection');
  await name.fill('Weekend');
  await click('Save');
  await click('Done');
  await click('Close contents');
  assert.deepEqual(await offset(), coords);
  await click('Library');
  await click('Add');
  await click('Paste Text');
  await page.getByPlaceholder('Title (optional)').fill(article);
  await page.locator('textarea').fill('A walk along a quiet street. '.repeat(450));
  await click('Save to Library');
  await button('Switch to pages').waitFor();
  await view.evaluate((el) => (el.scrollTop = 1155));
  await click('Switch to pages');
  assert.ok((await offset())[0] > 0);
  await click('Library');
  await click('Organise ' + article);
  await choose('Weekend');
  await click('New collection');
  await name.fill(' Weekend ');
  assert.equal(await button('Save').isDisabled(), true);
  await name.fill('Walking');
  await click('Save');
  await click('Done');
  await page.reload();
  await click(/^Favourites/);
  await button('All (1)').waitFor();
  assert.equal(await button('Read ' + article).count(), 0);
  assert.equal(await button(favourite).getAttribute('aria-pressed'), 'true');
  await click('Read ' + book);
  assert.deepEqual(await offset(), coords);
  await click('Library');
  await click(/^Collections/);
  await choose('Weekend');
  await button('All (2)').waitFor();
  await click('Read ' + article);
  await click('Switch to long scroll');
  assert.deepEqual(await offset(), [0, 1155]);
  await click('Library');
  await click(/^Collections/);
  await click('Edit Walking');
  await name.fill('Short reads');
  await click('Save');
  await choose('Short reads');
  await button('All (1)').waitFor();
  await click(/^Collections/);
  await click('Edit Short reads');
  await click('Delete collection');
  await click('Confirm deletion');
  await click('Done');
  await button('All (2)').waitFor();
  await click('Organise ' + book);
  await click('Remove from library');
  await click('Confirm removal from library');
  await button('All (1)').waitFor();
  await page.reload();
  await button('Favourites 0').waitFor();
  await click(/^Collections/);
  await button('Weekend 1').waitFor();
  assert.deepEqual(errors, []);
});
