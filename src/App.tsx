import { CollectionsSheet } from './components/Collections';
import { useShelves } from './core/shelves';
import React, { useEffect, useState } from 'react';
import { AddSheet } from './components/AddSheet';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { importArticleFromUrl, linkImportMessage } from './core/linkAdapters';
import { measureSavedCovers, repairMissingCovers } from './core/articleCovers';
import { usePapyrusStore } from './core/store';
import { PDF_FILTERS, READING_THEMES } from './core/themes';

export function App() {
  const {
    hydrated,
    view,
    documents,
    activeDocId,
    settings,
    toast,
    hydrate,
    addDocument,
    openDocument,
    showToast
  } = usePapyrusStore();

  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [failedShare, setFailedShare] = useState<{ url: string; error: string }>();

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!hydrated) return;
    void measureSavedCovers();
    repairMissingCovers();
    window.addEventListener('online', repairMissingCovers);
    return () => window.removeEventListener('online', repairMissingCovers);
  }, [hydrated]);

  const sheet = useShelves((s) => s.sheet);
  const activeDoc = documents.find((d) => d.id === activeDocId) || null;
  const theme = READING_THEMES[settings.theme];
  const isPdfReader = view === 'reader' && activeDoc?.kind === 'pdf';
  const pdfPalette = PDF_FILTERS[settings.pdfFilter];
  // Follow the active reading theme across the whole frontend; PDF reader uses its own filter palette.
  const inReader = view === 'reader' && Boolean(activeDoc);
  const dark = isPdfReader ? pdfPalette.dark : theme.dark;
  const isSepia = isPdfReader ? settings.pdfFilter === 'sepia' : settings.theme === 'sepia';
  const isOled = isPdfReader ? settings.pdfFilter === 'oled' : settings.theme === 'oled';
  const pageBg = inReader ? (isPdfReader ? pdfPalette.backdrop : theme.bg) : theme.libraryBg;

  // Keep iOS Safari / standalone PWA status bar, bottom safe area, and theme-color synced with current theme.
  useEffect(() => {
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', pageBg);
    }
    document.documentElement.style.backgroundColor = pageBg;
    document.body.style.backgroundColor = pageBg;
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }, [pageBg, dark]);

  // Handle Apple Shortcut deep-link: ?add=<encoded_url>
  useEffect(() => {
    if (!hydrated) return;
    const params = new URLSearchParams(window.location.search);
    const incomingUrl = params.get('add')?.trim();
    if (!incomingUrl) return;

    // Clean query string immediately so refresh doesn't re-import
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    window.history.replaceState({}, '', cleanUrl);

    showToast('Adapting shared link…');
    importArticleFromUrl(incomingUrl, settings.workerUrl)
      .then(async (doc) => {
        await addDocument(doc);
        showToast('Saved to Papyrus');
        openDocument(doc.id);
      })
      .catch((error) => {
        setFailedShare({ url: incomingUrl, error: linkImportMessage(error) });
        setAddSheetOpen(true);
      });
  }, [hydrated]);

  if (!hydrated) {
    return (
      <div
        className="fixed inset-0 flex flex-col items-center justify-center gap-3"
        style={{ background: '#F7F4EE', color: '#151922' }}
      >
        <img src="./icons/icon-192.png" alt="Papyrus" className="w-16 h-16 rounded-2xl" />
        <div className="text-xs tracking-wide opacity-70">Opening Papyrus…</div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 overflow-hidden"
      style={
        {
          background: pageBg,
          '--back': isOled ? '#121214' : dark ? '#17171a' : isSepia ? '#EFE5D1' : '#F7F4EE',
          '--button-fg': dark ? '#131d2a' : '#fff',
          '--panel': isOled ? '#1C1C1E' : dark ? '#27272b' : isSepia ? '#FBF6EC' : '#FFF',
          '--stroke': dark ? '#ffffff24' : isSepia ? 'rgba(92,69,43,0.14)' : 'rgba(21,25,34,0.08)',
          '--blue': dark ? '#8FB6E0' : isSepia ? '#B5651D' : '#2D5A8C',
          '--tint': dark ? '#8fb6e036' : isSepia ? 'rgba(181,101,29,0.12)' : 'rgba(45,90,140,0.09)',
          '--dim': dark ? '#b6b6bf' : isSepia ? '#7B6855' : '#7E828B',
          color: dark ? '#fff' : isSepia ? '#3B2F23' : '#151922'
        } as React.CSSProperties
      }
    >
      {sheet && <CollectionsSheet />}
      {view === 'reader' && activeDoc ? (
        <ReaderView key={activeDoc.id} doc={activeDoc} />
      ) : (
        <LibraryView
          onOpenAdd={() => {
            setFailedShare(undefined);
            setAddSheetOpen(true);
          }}
        />
      )}

      {addSheetOpen && (
        <AddSheet
          theme={theme}
          initialUrl={failedShare?.url}
          initialError={failedShare?.error}
          onClose={() => {
            setAddSheetOpen(false);
            setFailedShare(undefined);
          }}
        />
      )}

      {/* Dynamic Island-Style Floating Toast */}
      {toast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-full text-xs font-semibold shadow-xl pointer-events-none"
          style={{
            top: 'max(env(safe-area-inset-top), 14px)',
            background: '#08080A',
            color: '#FFFFFF',
            border: '1px solid rgba(255,255,255,0.14)'
          }}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default App;
