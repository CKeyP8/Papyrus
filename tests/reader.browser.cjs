// Run after npm run build, with Google Chrome and playwright-core available.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { chromium } = require('playwright-core');

async function sampleBook() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf', `<package>
    <metadata><title>The Far Shore</title><creator>Mara Ellis</creator></metadata>
    <manifest><item id="a" href="a.html"/><item id="b" href="b.html"/></manifest>
    <spine><itemref idref="a"/><itemref idref="b"/></spine>
  </package>`);
  const line = 'The lighthouse was still burning when I stepped out onto the quay. ';
  const paragraphs = Array.from({ length: 30 }, (_, i) =>
    `<p>Passage ${i}. ${line.repeat(i === 3 ? 80 : 5)}</p>`);
  zip.file('a.html', '<body><h1>The crossing</h1>' + paragraphs.join('') + '</body>');
  zip.file('b.html', '<body><h1>The headland</h1><p>' + line.repeat(30) + '</p></body>');
  return { name: 'sample.epub', mimeType: 'application/epub+zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) };
}

test('EPUB positions survive page turns, chapter boundaries and offline restarts', async t => {
  const { preview } = await import('vite');
  const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(8000);
  const touch = await page.context().newCDPSession(page);
  const text = label => page.getByText(label, { exact: true });
  const view = page.locator('.text-viewport');
  const slider = page.getByRole('slider', { name: 'Page', exact: true });
  const currentPage = async () => Number(await slider.inputValue());
  const scrollTop = () => view.evaluate(el => el.scrollTop);
  async function swipe(from, to, dy = 0) {
    const send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    await send('touchStart', [{ x: from, y: 320 }]);
    await send('touchMove', [{ x: to, y: 320 + dy }]);
    await send('touchEnd', []);
  }
  async function reopen() {
    await text('Continue Reading').click();
    await view.waitFor();
  }
  async function switchMode(label) {
    await page.getByTitle('Themes & Typography').click();
    await text(label).click();
    await page.keyboard.press('Escape');
  }

  await page.goto(server.resolvedUrls.local[0]);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await text('Add').click();
  await text('iPhone Files').click();
  await page.locator('input[type=file]').setInputFiles(await sampleBook());
  assert.equal(await currentPage(), 1);
  await swipe(307, 55);
  await swipe(307, 55);
  assert.equal(await currentPage(), 3);
  await swipe(195, 190, 170);
  assert.equal(await currentPage(), 3);
  const x = await view.evaluate(el => el.scrollLeft);
  assert.ok(x > 0);

  await text('Library').click();
  await reopen();
  assert.equal(await view.evaluate(el => el.scrollLeft), x);
  await page.context().setOffline(true);
  await page.reload();
  await reopen();
  assert.equal(await currentPage(), 3);
  assert.equal(await view.evaluate(el => el.scrollLeft), x);

  const last = Number(await slider.getAttribute('max'));
  await slider.press('End');
  assert.equal(await currentPage(), last);
  await swipe(307, 55);
  await text('The headland').waitFor();
  assert.equal(await currentPage(), 1);
  await swipe(55, 307);
  await text('The crossing').waitFor();
  assert.equal(await currentPage(), last);

  await switchMode('Vertical Scroll');
  await view.evaluate(el => { el.scrollTop = 2117; });
  await text('Library').click();
  await reopen();
  assert.equal(await scrollTop(), 2117);
  await view.evaluate(el => {
    el.scrollTop = 4111;
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.reload();
  await reopen();
  assert.equal(await scrollTop(), 4111);
  await switchMode('Swipe Pages');
  assert.ok(await currentPage() > 1);
  await switchMode('Vertical Scroll');
  assert.equal(await scrollTop(), 4111);
});
