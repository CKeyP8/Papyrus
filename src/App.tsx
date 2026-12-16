import { CollectionsSheet } from './components/Collections';
import { useShelves } from './core/shelves';
import React, { useEffect, useState } from 'react';
import { AddSheet } from './components/AddSheet';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { importArticleFromUrl } from './core/linkAdapters';
import { usePapyrusStore } from './core/store';
import { READING_THEMES } from './core/themes';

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
  const [sharedUrl, setSharedUrl] = useState('');

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Keep iOS PWA status-bar / theme-color meta synced with current reading theme
  useEffect(() => {
    const theme = READING_THEMES[settings.theme];
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', view === 'reader' ? theme.bg : '#F7F4EE');
    }
  }, [settings.theme, view]);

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
      .catch(() => {
        // If automatic capture hits an error, open Add Sheet prefilled with the URL so user sees the message/retry
        setSharedUrl(incomingUrl);
        setAddSheetOpen(true);
      });
  }, [hydrated]);

  const sheet = useShelves((s) => s.sheet);
  // The library is always light; sheets only turn dark inside a dark reading theme.
  const dark = view === 'reader' && (settings.theme === 'quiet' || settings.theme === 'oled');
  const activeDoc = documents.find((d) => d.id === activeDocId) || null;
  const theme = READING_THEMES[settings.theme];

  if (!hydrated) {
    return (
      <div
        className="h-full flex flex-col items-center justify-center gap-3"
        style={{ background: '#F7F4EE', color: '#151922' }}
      >
        <img src="./icons/icon-192.png" alt="Papyrus" className="w-16 h-16 rounded-2xl" />
        <div className="text-xs tracking-wide opacity-70">Opening Papyrus…</div>
      </div>
    );
  }

  return (
    <div
      className="h-full w-full relative overflow-hidden"
      style={
        {
          '--back': dark ? '#17171a' : '#F7F4EE',
          '--panel': dark ? '#27272b' : '#FFF',
          '--stroke': dark ? '#ffffff24' : 'rgba(21,25,34,0.08)',
          '--blue': dark ? '#8FB6E0' : '#2D5A8C',
          '--tint': dark ? '#8fb6e036' : 'rgba(45,90,140,0.09)',
          '--dim': dark ? '#b6b6bf' : '#7E828B',
          color: dark ? '#fff' : '#151922'
        } as React.CSSProperties
      }
    >
      {sheet && <CollectionsSheet />}
      {view === 'reader' && activeDoc ? (
        <ReaderView key={activeDoc.id} doc={activeDoc} />
      ) : (
        <LibraryView
          onOpenAdd={() => {
            setSharedUrl('');
            setAddSheetOpen(true);
          }}
        />
      )}

      {addSheetOpen && (
        <AddSheet
          theme={theme}
          initialUrl={sharedUrl}
          onClose={() => {
            setAddSheetOpen(false);
            setSharedUrl('');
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
