import { useState } from 'react';
import {
  ChevronRight,
  Copy,
  Ellipsis,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  SquarePen,
  StickyNote,
  Trash2,
  BookOpen
} from 'lucide-react';
import type { PersonalNote, HighlightItem, PapyrusDocument } from '../core/types';
import { usePapyrusStore } from '../core/store';
import { savedAgo } from './Collections';
import { ChatList } from './ChatList';

type Note = HighlightItem | PersonalNote;
type Operation = 'menu' | 'edit' | 'remove' | 'erase';
const colors = { yellow: '#ebbb37', blue: '#6a96d0', green: '#66ab88', pink: '#da88ac' };
const stamp = (n: Note) => n.updatedAt ?? ('createdAt' in n ? n.createdAt : 0);
const isPassage = (n: Note): n is HighlightItem => 'paraId' in n;
function passage(doc: PapyrusDocument, h: HighlightItem) {
  if (doc.kind === 'pdf') return 'p. ' + (h.pageIdx + 1);
  if (doc.kind === 'epub') return 'Ch. ' + (h.chapterIdx + 1);
  const p = doc.chapters[h.chapterIdx]?.paragraphs.findIndex((p) => p.id === h.paraId);
  return p >= 0 ? '¶' + (p + 1) : 'passage';
}

export function Notebook() {
  const {
    documents,
    notes,
    highlights,
    saveNotes,
    updateHighlight,
    deleteHighlight,
    showToast,
    openDocument,
    setReaderIntent,
    notebookTab: tab,
    setNotebookTab
  } = usePapyrusStore();
  const [search, setSearch] = useState('');
  const [choose, setChoose] = useState(false);
  const [selected, select] = useState<Note | null>(null);
  const [operation, setOperation] = useState<Operation>('menu');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const source = (n: Note) => (isPassage(n) ? documents.find((d) => d.id === n.docId) : undefined);
  const openChat = (doc: PapyrusDocument, chatId: string | null) => {
    setReaderIntent({ chatId });
    openDocument(doc.id);
  };
  const openPassage = (h: HighlightItem) => {
    setReaderIntent({ highlight: h });
    openDocument(h.docId);
  };
  const open = (n: Note, action: Operation) => {
    setTitle(isPassage(n) ? '' : n.title);
    setText(isPassage(n) ? n.note : n.text);
    setOperation(action);
    select(n);
    setError('');
  };
  const close = () => {
    if (!saving) {
      select(null);
      setChoose(false);
    }
  };
  const exportNotes = async () => {
    const out = notes
      .map((n) => '### ' + n.title + '\n\n' + n.text)
      .concat(
        highlights.map((h) => {
          const doc = source(h);
          return (
            '### ' +
            (doc ? doc.title + ' · ' + passage(doc, h) : 'Saved highlight') +
            '\n> ' +
            h.text +
            (h.note ? '\n\n**Note** ' + h.note : '')
          );
        })
      )
      .join('\n\n---\n\n');
    try {
      await navigator.clipboard.writeText(out);
      showToast('Notes and highlights copied as Markdown');
    } catch {
      showToast('Could not access the clipboard');
    }
  };

  async function commit() {
    if (!selected || saving) return;
    setSaving(true);
    const pin = operation === 'menu',
      updatedAt = Date.now();
    try {
      if (isPassage(selected)) {
        if (operation === 'erase') await deleteHighlight(selected.id);
        else
          await updateHighlight(
            pin
              ? { ...selected, pinned: !selected.pinned }
              : {
                  ...selected,
                  updatedAt,
                  note: operation === 'remove' ? '' : text.trim(),
                  pinned: operation !== 'remove' && selected.pinned
                }
          );
      } else {
        const others = notes.filter((n) => n.id !== selected.id);
        const updated = pin
          ? { ...selected, pinned: !selected.pinned }
          : {
              ...selected,
              title: title.trim() || text.trim().split('\n')[0].slice(0, 55),
              text: text.trim(),
              updatedAt
            };
        await saveNotes(operation === 'remove' ? others : [updated, ...others]);
      }
      select(null);
      if (operation === 'edit') {
        setSearch('');
        showToast('Note saved to Notebook');
      }
    } catch {
      setError('Could not save changes. Check device storage and try again.');
    } finally {
      setSaving(false);
    }
  }
  const hits = (n: Note) =>
    [n.text, isPassage(n) ? n.note : n.title, source(n)?.title]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase());
  const entries: Note[] = (tab === 'Highlights' ? highlights : [...notes, ...highlights.filter((h) => h.note)])
    .filter(hits)
    .sort((a, b) => stamp(b) - stamp(a));
  function row(n: Note) {
    const doc = source(n),
      hl = isPassage(n) ? n : null;
    const highlight = tab === 'Highlights';
    const edit = () => open(n, 'edit');
    return (
      <article className="paperNote" key={n.id}>
        <div className="lr">
          <span className="meta">
            {hl ? (
              <>
                <i style={{ background: colors[hl.color] }} />
                <span className="trunc">{doc?.title || 'Removed item'}</span>
              </>
            ) : (
              <>
                <StickyNote size={14} />
                Personal note
              </>
            )}
          </span>
          <button
            className="quietbutton"
            aria-label={'Options for ' + (isPassage(n) ? 'passage' : n.title)}
            onClick={() => open(n, 'menu')}
          >
            <Ellipsis size={19} />
          </button>
        </div>
        <button className="notebody" onClick={highlight && hl ? () => openPassage(hl) : edit}>
          {isPassage(n) ? (
            <>
              <q style={{ borderColor: colors[n.color] }}>{n.text}</q>
              {!highlight && <p>{n.note}</p>}
            </>
          ) : (
            <>
              <h3>{n.title}</h3>
              <p>{n.text}</p>
            </>
          )}
        </button>
        <div className="lr small muted">
          {highlight && hl ? (
            <button className="source" onClick={edit}>
              <SquarePen size={14} />
              {hl.note ? 'Edit note' : 'Add note'}
            </button>
          ) : (
            <span>{savedAgo(stamp(n))}</span>
          )}
          {hl && doc ? (
            <button onClick={() => openPassage(hl)} className="source">
              Open {passage(doc, hl)} <ChevronRight size={14} />
            </button>
          ) : (
            <button aria-label="Edit note" onClick={edit}>
              <Pencil size={14} />
            </button>
          )}
        </div>
      </article>
    );
  }
  const isHl = selected && isPassage(selected);
  return (
    <div className="notebook journal">
      <div className="lr journalHead">
        <h1>Notebook</h1>
        <div className="toolsN">
          {tab !== 'Chats' && notes.length + highlights.length > 0 && (
            <button onClick={exportNotes} className="round" title="Copy Markdown" aria-label="Copy Markdown">
              <Copy size={16} />
            </button>
          )}
          {tab === 'Notes' && (
            <button
              className="solid pill"
              onClick={() => open({ title: '', text: '', id: crypto.randomUUID(), updatedAt: 0 }, 'edit')}
            >
              <Plus size={15} />
              New note
            </button>
          )}
          {tab === 'Chats' && (
            <button onClick={() => setChoose(true)} className="solid pill">
              <Plus size={15} />
              New chat
            </button>
          )}
        </div>
      </div>
      <div className="segN">
        {(['Notes', 'Highlights', 'Chats'] as const).map((label) => (
          <button
            key={label}
            aria-pressed={label === tab}
            onClick={() => {
              setNotebookTab(label);
              setSearch('');
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="findN">
        <Search size={16} />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            {
              Notes: 'Search notes and titles',
              Highlights: 'Search highlighted passages',
              Chats: 'Search chats and messages'
            }[tab]
          }
        />
      </label>
      {tab === 'Chats' ? (
        <ChatList documents={documents} search={search} onOpen={(doc, c) => openChat(doc, c.id)} />
      ) : (
        <>
          {[true, false].map((pin) => {
            const list = entries.filter((n) => (tab === 'Notes' && !!n.pinned) === pin);
            return list.length ? (
              <section key={String(pin)}>
                <h3 className="subhead">
                  {pin ? (
                    <>
                      <Pin size={14} />
                      Pinned
                    </>
                  ) : tab === 'Notes' ? (
                    'Recent'
                  ) : (
                    'Saved passages'
                  )}
                </h3>
                <div className="stack">{list.map(row)}</div>
              </section>
            ) : null;
          })}
          {!entries.length && (
            <p className="emptyN">
              {search
                ? 'No matches.'
                : tab === 'Notes'
                  ? 'Write a new note or hold a passage while reading to add a thought.'
                  : 'Hold a passage in the reader to highlight it.'}
            </p>
          )}
        </>
      )}
      {(selected || choose) && (
        <div className="veil" onClick={close}>
          <div className="popup anim-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="handle" />
            <div className="lr">
              <b className="trunc">
                {choose
                  ? 'Choose a title'
                  : operation === 'edit'
                    ? selected && stamp(selected) && (!isPassage(selected) || selected.note)
                      ? 'Edit note'
                      : 'New note'
                    : operation === 'menu'
                      ? 'Options'
                      : operation === 'remove'
                        ? 'Delete note?'
                        : 'Delete highlight?'}
              </b>
              <button onClick={close} className="source">
                Cancel
              </button>
            </div>
            {choose && (
              <div className="optionsN">
                {documents.length ? (
                  documents.map((d) => (
                    <button key={d.id} onClick={() => openChat(d, null)}>
                      <BookOpen size={16} />
                      {d.title}
                    </button>
                  ))
                ) : (
                  <p className="emptyN">Add something to the library first.</p>
                )}
              </div>
            )}
            {selected &&
              (operation === 'edit' ? (
                <>
                  {isPassage(selected) ? (
                    <q style={{ borderColor: colors[selected.color] }}>{selected.text}</q>
                  ) : (
                    <input
                      className="fieldN"
                      aria-label="Title"
                      maxLength={100}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Title (optional)"
                    />
                  )}
                  <textarea
                    className="fieldN"
                    rows={6}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Write a thought…"
                  />
                  <button className="solid keep pill" disabled={saving || !text.trim()} onClick={commit}>
                    Save note
                  </button>
                </>
              ) : operation === 'menu' ? (
                <div className="optionsN">
                  {(!isHl || selected.note) && (
                    <button disabled={saving} onClick={commit}>
                      {selected.pinned ? (
                        <>
                          <PinOff size={17} />
                          Unpin note
                        </>
                      ) : (
                        <>
                          <Pin size={17} />
                          Pin note
                        </>
                      )}
                    </button>
                  )}
                  <button onClick={() => setOperation('edit')}>
                    <Pencil size={17} />
                    {isHl && !selected.note ? 'Add note' : 'Edit note'}
                  </button>
                  {(!isHl || selected.note) && (
                    <button className="red" onClick={() => setOperation('remove')}>
                      <Trash2 size={17} />
                      Delete note
                    </button>
                  )}
                  {isHl && (
                    <button className="red" onClick={() => setOperation('erase')}>
                      <Trash2 size={17} />
                      Delete highlight
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <p className="muted">
                    {operation === 'erase'
                      ? 'The highlight and its attached note will be removed.'
                      : isHl
                        ? 'The highlighted passage will stay in your Notebook.'
                        : 'This permanently removes your personal note.'}
                  </p>
                  <button className="red keep pill" disabled={saving} onClick={commit}>
                    Confirm deletion
                  </button>
                </>
              ))}
            {error && <p role="alert">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
