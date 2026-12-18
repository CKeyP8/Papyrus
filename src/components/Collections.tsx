import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  Ellipsis,
  Folder,
  FolderPlus,
  Heart,
  ImagePlus,
  Library,
  Pencil,
  Trash2,
  X
} from 'lucide-react';
import { usePapyrusStore } from '../core/store';
import { useShelves, toggle, type Collection } from '../core/shelves';
import type { PapyrusDocument } from '../core/types';
import { SmartBookCover } from './PlatformLogo';
import { importArticleFromUrl } from '../core/linkAdapters';
import { prepareCover } from '../platform/cover';
import './collections.css';

function FindCover({ doc, inMenu = false }: { doc: PapyrusDocument; inMenu?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (doc.kind !== 'article' || !doc.sourceUrl) return null;
  const source = doc.sourceUrl;
  const refresh = async () => {
    const { settings, updateCover, showToast } = usePapyrusStore.getState();
    setBusy(true);
    setProblem('');
    try {
      const fresh = await importArticleFromUrl(source, settings.workerUrl);
      await prepareCover(fresh, settings.workerUrl);
      if (!fresh.coverImage || !fresh.hasOriginalCover) throw new Error('No cover found');
      if (doc.coverImage?.startsWith('data:') && !fresh.coverImage.startsWith('data:')) {
        setProblem('Kept your offline cover. The new one is online only.');
        return;
      }
      const { coverImage, coverTone, hasOriginalCover, jacketColor } = fresh;
      await updateCover(doc.id, { coverImage, coverTone, hasOriginalCover, jacketColor });
      if (inMenu) useShelves.getState().open(null);
      showToast(coverImage.startsWith('data:') ? 'Cover saved offline' : 'Cover found · online only');
    } catch {
      setProblem('Couldn’t update the cover. Try again when online.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className={inMenu ? 'shelf-row' : 'find-cover'} onClick={refresh} disabled={busy}>
        {inMenu && <ImagePlus size={18} />}
        {busy ? 'Checking…' : doc.hasOriginalCover ? 'Refresh cover' : 'Find cover'}
      </button>
      {problem && (
        <small role="alert" className="text-xs">
          {problem}
        </small>
      )}
    </>
  );
}

export function ShelfFilters() {
  const { selection, select, favourites, collections, open, error } = useShelves();
  const current = collections.find((c) => c.id === selection);
  const hearts = selection === 'hearts';
  return (
    <div>
      <div className="shelf-filters">
        <button onClick={() => select(hearts ? null : 'hearts')} aria-pressed={hearts}>
          <Heart size={18} color="#ff375f" fill={hearts ? '#ff375f' : 'none'} />
          Favourites <small>{favourites.length}</small>
        </button>
        <button onClick={() => open('collections')} aria-haspopup="dialog" data-current={Boolean(current)}>
          <Folder color="var(--blue)" size={18} /> Collections <small>{collections.length}</small>
          <ChevronRight size={13} className="opacity-50" />
        </button>
      </div>
      {current && (
        <div className="mt-3 flex items-center gap-2">
          <span className="text-base truncate font-semibold">{current.name}</span>
          <button
            className="text-sm ml-auto flex gap-1 items-center"
            style={{ color: 'var(--blue)' }}
            onClick={() => select(null)}
          >
            Clear <X size={14} />
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-500 text-sm">
          {error}
        </p>
      )}
    </div>
  );
}

/** "2h ago", "Yesterday", "3 days ago"… for when an item was saved. */
export function savedAgo(time: number, now = Date.now()) {
  const m = Math.max(0, Math.round((now - time) / 60000));
  if (m < 60) return m <= 1 ? 'Just now' : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  const w = Math.round(d / 7);
  return w === 1 ? 'Last week' : w < 5 ? `${w} weeks ago` : new Date(time).toLocaleDateString();
}

/** A cover with its title underneath. `wide` is the 16:9 article card. */
export function ShelfItem({ doc, wide = false }: { doc: PapyrusDocument; wide?: boolean }) {
  const openDocument = usePapyrusStore((s) => s.openDocument);
  const { favourites, toggleFavourite, open } = useShelves();
  const loved = favourites.includes(doc.id);
  const isArticle = doc.kind === 'article';
  const meta = isArticle
    ? [doc.author, doc.chapters[0]?.readTime, savedAgo(doc.addedAt)].filter(Boolean).join(' · ')
    : doc.kind === 'pdf'
      ? `${doc.totalPages} pages`
      : doc.author;
  const fresh = isArticle && doc.lastOpenedAt <= doc.addedAt + 1000 && doc.progressPct <= 1;
  return (
    <div className="relative min-w-0 shelf-item">
      <button
        className="cursor-pointer text-left block w-full active:scale-[0.97] transition"
        onClick={() => openDocument(doc.id)}
        aria-label={`Read ${doc.title}`}
      >
        <SmartBookCover doc={doc} wide={wide} />
      </button>
      {fresh && <span className="shelf-new" aria-label="Unread" />}
      <div className="shelf-actions">
        <button aria-pressed={loved} aria-label={`Favourite ${doc.title}`} onClick={() => toggleFavourite(doc.id)}>
          <Heart size={16} fill={loved ? '#ff4768' : 'none'} color={loved ? '#ff4768' : 'white'} />
        </button>
        <button aria-label={`Organise ${doc.title}`} onClick={() => open({ item: doc.id })}>
          <Ellipsis size={17} />
        </button>
      </div>
      {isArticle && !wide && (
        <div className="jacketMeta">
          <span>{doc.chapters[0]?.readTime} read</span>
          {!doc.hasOriginalCover && doc.sourceUrl ? (
            <FindCover doc={doc} />
          ) : (
            <span>{doc.progressPct > 1 ? doc.progressPct + '%' : 'Unread'}</span>
          )}
        </div>
      )}
      <div className="original-caption">
        <div
          className={`font-display font-semibold leading-snug mt-2 ${wide ? 'text-[14.5px] line-clamp-2' : 'text-[13px] line-clamp-2'}`}
        >
          {doc.title}
        </div>
        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--dim)' }}>
          {meta}
        </div>
      </div>
      {doc.progressPct > 1 && doc.progressPct < 100 && (
        <div className="shelf-progress" aria-label={`${doc.progressPct}% read`}>
          <i style={{ width: `${doc.progressPct}%` }} />
        </div>
      )}
    </div>
  );
}

export function ReaderShelfActions({ doc }: { doc: PapyrusDocument }) {
  const { favourites, toggleFavourite, open } = useShelves();
  const loved = favourites.includes(doc.id);
  return (
    <div className="reader-shelf">
      <button
        aria-label={'Favourite ' + doc.title}
        aria-pressed={loved}
        onClick={() => toggleFavourite(doc.id)}
        title="Favourite"
      >
        <Heart size={19} fill={loved ? '#ff375f' : 'none'} color="#ff375f" />
      </button>
      <button aria-label={'Organise ' + doc.title} title="Add to collections" onClick={() => open({ item: doc.id })}>
        <FolderPlus size={20} color="var(--blue)" />
      </button>
    </div>
  );
}

function CollectionIcon({ collection }: { collection: Collection }) {
  const documents = usePapyrusStore((s) => s.documents);
  const books = collection.items
    .slice(0, 3)
    .map((id) => documents.find((d) => d.id === id))
    .filter((d): d is PapyrusDocument => !!d);
  return (
    <span className="collection-icon" aria-hidden="true">
      {books.length ? (
        books.map((book, i) => (
          <span key={book.id} style={{ zIndex: 3 - i }}>
            <SmartBookCover doc={book} compact />
          </span>
        ))
      ) : (
        <Folder size={22} color="var(--blue)" fill="var(--tint)" />
      )}
    </span>
  );
}

export function CollectionsSheet() {
  const { documents, deleteDocument, showToast, view } = usePapyrusStore();
  const { sheet, collections, open, select, selection, save, remove, toggleItem, error } = useShelves();
  const makeBlank = (itemId?: string): Collection => ({
    id: crypto.randomUUID?.() ?? 'shelf-' + Date.now() + '-' + Math.random().toString(36).slice(-5),
    name: '',
    items: itemId ? [itemId] : []
  });
  const directDraft = sheet === 'new' || (sheet !== null && typeof sheet === 'object' && 'edit' in sheet);
  const [draft, setDraft] = useState<Collection | null>(() => {
    if (sheet === 'new') return makeBlank();
    if (sheet && typeof sheet === 'object' && 'edit' in sheet) {
      return collections.find((c) => c.id === sheet.edit) ?? null;
    }
    return null;
  });
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const item =
    sheet && typeof sheet === 'object' && 'item' in sheet ? documents.find((d) => d.id === sheet.item) : null;
  const editing = draft && collections.some((c) => c.id === draft.id);
  const name = draft?.name.trim();
  const duplicate = name && collections.some((c) => c.id !== draft?.id && c.name.toLowerCase() === name.toLowerCase());
  const close = () => open(null);
  const exitDraft = () => {
    setConfirm(false);
    if (directDraft) close();
    else setDraft(null);
  };

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  function edit(entry?: Collection) {
    setConfirm(false);
    setQuery('');
    setDraft(entry ?? makeBlank(item?.id));
  }

  function commit() {
    if (!draft || !name || duplicate) return;
    save({ ...draft, name });
    exitDraft();
  }

  return (
    <dialog
      ref={dialog}
      className="shelf-dialog"
      aria-label={draft ? 'Edit collection' : 'Collections'}
      onCancel={(e) => {
        e.preventDefault();
        if (confirm) setConfirm(false);
        else if (draft) exitDraft();
        else close();
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) close();
      }}
    >
      <section className="shelf-sheet anim-sheet safe-pb">
        <div className="mx-auto w-9 h-1 rounded-full bg-neutral-400/40 mb-3 shrink-0" />
        <div className="flex items-center justify-between mb-3 gap-2">
          {draft && (
            <button className="back" onClick={exitDraft} aria-label="Cancel changes">
              <ChevronLeft size={21} />
            </button>
          )}
          <h2 className="font-bold text-xl tracking-tight flex-1 truncate">
            {draft ? (editing ? 'Edit collection' : 'New collection') : item ? 'Add to collections' : 'Collections'}
          </h2>
          {draft ? (
            <button className="save" disabled={!name || Boolean(duplicate)} onClick={commit}>
              Save
            </button>
          ) : (
            <button className="save" onClick={close}>
              Done
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="overflow-y-auto no-scrollbar space-y-3">
          {draft ? (
            <>
              <input
                autoFocus
                maxLength={48}
                aria-label="Collection name"
                autoComplete="off"
                placeholder="Collection name"
                value={draft.name}
                onChange={(e) => {
                  setConfirm(false);
                  setDraft({ ...draft, name: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit();
                }}
              />
              {duplicate && (
                <p role="alert" className="text-sm text-red-500">
                  A collection already has that name.
                </p>
              )}
              <div className="text-xs uppercase tracking-wider opacity-65 font-semibold">
                Items · {draft.items.length} selected
              </div>
              {documents.length > 6 && (
                <input
                  type="search"
                  placeholder="Search your library"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              <div className="shelf-group">
                {documents
                  .filter((d) => (d.title + ' ' + d.author).toLowerCase().includes(query.toLowerCase()))
                  .map((d) => (
                    <button
                      key={d.id}
                      className="shelf-row"
                      onClick={() => setDraft({ ...draft, items: toggle(draft.items, d.id) })}
                      aria-pressed={draft.items.includes(d.id)}
                    >
                      <span className="w-9 shrink-0">
                        <SmartBookCover doc={d} compact />
                      </span>
                      <span className="flex-1 min-w-0">
                        <b className="block truncate">{d.title}</b>
                        <small className="block truncate">{d.author}</small>
                      </span>
                      {draft.items.includes(d.id) ? (
                        <CircleCheck size={21} color="var(--blue)" />
                      ) : (
                        <Circle size={21} opacity={0.25} />
                      )}
                    </button>
                  ))}
              </div>
              {editing && (
                <button
                  className="shelf-row danger"
                  onClick={() => {
                    if (!confirm) return setConfirm(true);
                    remove(draft.id);
                    exitDraft();
                  }}
                >
                  <Trash2 size={17} />
                  {confirm ? 'Confirm deletion' : 'Delete collection'}
                </button>
              )}
              {editing && (
                <p className="text-xs opacity-65 text-center">
                  Deleting this collection keeps all its items in your library.
                </p>
              )}
            </>
          ) : (
            <>
              {item && (
                <div className="flex gap-3 items-center mb-4">
                  <span className="w-11 shrink-0">
                    <SmartBookCover doc={item} compact />
                  </span>
                  <div className="min-w-0">
                    <strong className="text-sm block truncate">{item.title}</strong>
                    <small className="block truncate">{item.author}</small>
                  </div>
                </div>
              )}
              <div className="shelf-group">
                {!item && (
                  <button className="shelf-row" onClick={() => select(null)}>
                    <span className="collection-icon">
                      <Library color="var(--blue)" size={22} />
                    </span>
                    <span className="flex-1">All items</span>
                    <small>{documents.length}</small>
                    {!selection && <Check size={17} color="var(--blue)" />}
                  </button>
                )}
                {!collections.length && (
                  <p className="px-4 py-3 text-sm opacity-70">Create a collection to group books, articles and PDFs.</p>
                )}
                {collections.map((c) => {
                  const checked = item ? c.items.includes(item.id) : selection === c.id;
                  return (
                    <div className="shelf-row-group" key={c.id}>
                      <button
                        className="shelf-row"
                        aria-pressed={checked}
                        onClick={() => {
                          setConfirm(false);
                          if (item) toggleItem(c.id, item.id);
                          else select(c.id);
                        }}
                      >
                        <CollectionIcon collection={c} />
                        <span className="truncate flex-1">{c.name}</span>
                        <small>{c.items.length}</small>
                        {checked && <Check size={18} color="var(--blue)" />}
                        {item && !checked && <Circle opacity={0.25} size={18} />}
                      </button>
                      {!item && (
                        <button className="edit" aria-label={`Edit ${c.name}`} onClick={() => edit(c)}>
                          <Pencil size={16} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <button className="shelf-row new" onClick={() => edit()}>
                <FolderPlus size={20} /> New collection
              </button>
              {item && <FindCover doc={item} inMenu />}
              {item && view === 'library' && (
                <button
                  className="shelf-row danger"
                  onClick={async () => {
                    if (!confirm) return setConfirm(true);
                    await deleteDocument(item.id);
                    close();
                    showToast('Removed from Library');
                  }}
                >
                  <Trash2 size={17} />
                  {confirm ? 'Confirm removal from library' : 'Remove from library'}
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </dialog>
  );
}
