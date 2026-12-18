import React, { useRef, useState } from 'react';
import { FileText, Link2, Loader2, Type, Upload, X } from 'lucide-react';
import { createManualArticle, detectPlatform, importArticleFromUrl } from '../core/linkAdapters';
import { usePapyrusStore } from '../core/store';
import type { ThemePalette } from '../core/themes';
import { parseEpubFile } from '../platform/epubParser';
import { parsePdfFile } from '../platform/pdfParser';
import { PLATFORM_META, PlatformGlyph } from './PlatformLogo';

interface AddSheetProps {
  theme: ThemePalette;
  initialUrl?: string;
  onClose: () => void;
}

export const AddSheet: React.FC<AddSheetProps> = ({ theme, initialUrl = '', onClose }) => {
  const [tab, setTab] = useState<'link' | 'files' | 'paste'>('link');
  const [url, setUrl] = useState(initialUrl);
  const [manualTitle, setManualTitle] = useState('');
  const [manualText, setManualText] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { settings, addDocument, openDocument, showToast } = usePapyrusStore();

  const detected = url.trim().length > 6 ? detectPlatform(url.trim().startsWith('http') ? url.trim() : `https://${url.trim()}`) : null;

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setErrorMsg('');
    setBusy(true);
    setStatusMsg('Extracting article & cover image…');
    try {
      const doc = await importArticleFromUrl(url.trim(), settings.workerUrl);
      await addDocument(doc);
      showToast(`Saved from ${PLATFORM_META[doc.platform].label}`);
      onClose();
      openDocument(doc.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract content from this link.');
    } finally {
      setBusy(false);
      setStatusMsg('');
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrorMsg('');
    setBusy(true);

    let lastOpenedId: string | null = null;
    try {
      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.epub')) {
          setStatusMsg(`Unpacking EPUB: ${file.name}…`);
          const doc = await parseEpubFile(file);
          await addDocument(doc);
          lastOpenedId = doc.id;
        } else if (lower.endsWith('.pdf')) {
          setStatusMsg(`Indexing PDF: ${file.name}…`);
          const { doc, buffer } = await parsePdfFile(file);
          await addDocument(doc, { buffer, mimeType: 'application/pdf' });
          lastOpenedId = doc.id;
        } else {
          throw new Error(`Unsupported file "${file.name}". Please choose an .epub or .pdf file.`);
        }
      }
      showToast(files.length > 1 ? `Imported ${files.length} files` : `Imported ${files[0].name}`);
      onClose();
      if (lastOpenedId) openDocument(lastOpenedId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not import selected file.');
    } finally {
      setBusy(false);
      setStatusMsg('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    const doc = createManualArticle(manualTitle, manualText, 'web');
    await addDocument(doc);
    showToast('Saved text to Library');
    onClose();
    openDocument(doc.id);
  };

  const isOled = theme.id === 'oled';
  const isSepia = theme.id === 'sepia';
  const sheetBg = isOled ? '#121214' : theme.dark ? '#1C1C1E' : isSepia ? '#EFE5D1' : '#F2F2F7';
  const cardBg = isOled ? '#1C1C1E' : theme.dark ? '#2C2C2E' : isSepia ? '#FBF6EC' : '#FFFFFF';

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col justify-end"
      style={{ background: 'rgba(0,0,0,0.42)', backdropFilter: 'blur(3px)' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-sheet w-full max-w-xl mx-auto rounded-t-[28px] px-4 pt-3 safe-pb flex flex-col"
        style={{ background: sheetBg, maxHeight: '84vh', boxShadow: '0 -12px 36px rgba(0,0,0,0.28)' }}
      >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-3 shrink-0"
          style={{ background: theme.dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)' }}
        />

        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold" style={{ color: theme.text }}>
            Add to Papyrus
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
            style={{ background: cardBg, color: theme.muted }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Segmented Control */}
        <div
          className="rounded-xl p-1 grid grid-cols-3 gap-1 mb-4"
          style={{ background: theme.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }}
        >
          {[
            { id: 'link' as const, label: 'Web Link', icon: <Link2 size={14} /> },
            { id: 'files' as const, label: 'iPhone Files', icon: <FileText size={14} /> },
            { id: 'paste' as const, label: 'Paste Text', icon: <Type size={14} /> }
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setErrorMsg('');
              }}
              className="py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
              style={{
                background: tab === t.id ? cardBg : 'transparent',
                color: tab === t.id ? theme.text : theme.muted
              }}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="overflow-y-auto no-scrollbar pb-2">
          {tab === 'link' && (
            <form onSubmit={handleSaveLink} className="space-y-3">
              <div
                className="rounded-2xl p-3 flex items-center gap-2.5"
                style={{ background: cardBg, border: `1px solid ${theme.border}` }}
              >
                {detected && (
                  <span
                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                    style={{ background: PLATFORM_META[detected].badgeBg }}
                  >
                    <PlatformGlyph platform={detected} size={14} color="#fff" />
                  </span>
                )}
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="Paste X, Reddit, Medium, HN, or blog URL…"
                  className="flex-1 bg-transparent outline-none text-sm"
                  style={{ color: theme.text }}
                  autoFocus
                />
              </div>

              <button
                type="submit"
                disabled={busy || !url.trim()}
                className="w-full py-3 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                style={{ background: theme.accent, color: theme.onAccent }}
              >
                {busy ? <Loader2 size={16} className="animate-spin" /> : null}
                <span>{busy ? statusMsg || 'Adapting…' : 'Adapt Into Readable Article'}</span>
              </button>

              <div
                className="rounded-2xl p-3 text-xs leading-relaxed space-y-1"
                style={{ background: cardBg, color: theme.muted, border: `1px solid ${theme.border}` }}
              >
                <div>
                  <strong style={{ color: theme.text }}>X Threads Tip:</strong> For multi-tweet threads (1/15…15/15), paste or share the <strong style={{ color: theme.text }}>last tweet</strong> — Papyrus walks upward and unrolls the full thread automatically for $0.
                </div>
                <div>
                  <strong style={{ color: theme.text }}>Covers:</strong> Papyrus automatically uses the post’s original cover image, falling back cleanly to the platform logo when none exists.
                </div>
              </div>
            </form>
          )}

          {tab === 'files' && (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf,application/epub+zip,application/pdf"
                multiple
                onChange={handleFilePick}
                className="hidden"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-2xl p-7 flex flex-col items-center justify-center gap-2.5 cursor-pointer transition active:scale-[0.98]"
                style={{
                  background: cardBg,
                  border: `1.5px dashed ${theme.accent}`,
                  color: theme.text
                }}
              >
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{ background: `${theme.accent}1A`, color: theme.accent }}
                >
                  {busy ? <Loader2 size={24} className="animate-spin" /> : <Upload size={24} />}
                </div>
                <div className="text-sm font-semibold">
                  {busy ? statusMsg : 'Choose .epub or .pdf from Files'}
                </div>
                <div className="text-xs text-center max-w-xs" style={{ color: theme.muted }}>
                  Opens your iPhone Files app &amp; iCloud Drive. Books and PDFs are stored 100% locally for offline reading.
                </div>
              </button>
            </div>
          )}

          {tab === 'paste' && (
            <form onSubmit={handleSaveManual} className="space-y-3">
              <input
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Title (optional)"
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                style={{ background: cardBg, color: theme.text, border: `1px solid ${theme.border}` }}
              />
              <textarea
                rows={6}
                required
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="Paste any article, thread, or notes here to read cleanly with highlights, AI Q&A, and audio…"
                className="w-full rounded-xl p-3.5 text-sm outline-none resize-none"
                style={{ background: cardBg, color: theme.text, border: `1px solid ${theme.border}` }}
              />
              <button
                type="submit"
                className="w-full py-3 rounded-2xl text-sm font-semibold cursor-pointer"
                style={{ background: theme.accent, color: theme.onAccent }}
              >
                Save to Library
              </button>
            </form>
          )}

          {errorMsg && (
            <div className="mt-3 rounded-xl p-3 text-xs bg-red-500/15 text-red-500 border border-red-500/25">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
