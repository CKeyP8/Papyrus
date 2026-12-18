import { useState } from 'react';
import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import type { ChatThread, PapyrusDocument } from '../core/types';
import { usePapyrusStore } from '../core/store';
import { savedAgo } from './Collections';
import { SmartBookCover } from './PlatformLogo';
import './notebook.css';

interface Entry {
  doc: PapyrusDocument;
  chat: ChatThread;
}
interface Props {
  documents: PapyrusDocument[];
  search: string;
  onOpen: (doc: PapyrusDocument, chat: ChatThread) => void;
}

export function ChatList({ documents, search, onOpen }: Props) {
  const { saveChat, deleteChat } = usePapyrusStore();
  const [current, setCurrent] = useState<Entry | null>(null);
  const [action, setAction] = useState<'menu' | 'rename' | 'delete'>('menu');
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const query = search.toLowerCase().trim();
  const chats = documents
    .flatMap((doc) => (doc.chats ?? []).map((chat) => ({ doc, chat })))
    .filter(({ doc, chat }) =>
      [doc.title, chat.title, ...chat.messages.map((m) => m.content)].some((s) => s.toLowerCase().includes(query))
    )
    .sort((a, b) => b.chat.updatedAt - a.chat.updatedAt);

  async function commit() {
    if (!current) return;
    const { doc, chat } = current;
    try {
      if (action === 'delete') await deleteChat(doc.id, chat.id);
      else
        await saveChat(
          doc.id,
          action === 'rename' ? { ...chat, title: title.trim() } : { ...chat, pinned: !chat.pinned }
        );
      setCurrent(null);
    } catch {
      setError('Could not save this change. Try again.');
    }
  }

  function row({ doc, chat }: Entry) {
    const count = chat.messages.filter((m) => m.role === 'user').length;
    return (
      <article key={chat.id} className="paperNote talkRow">
        <button onClick={() => onOpen(doc, chat)}>
          <span className={doc.kind === 'article' ? 'chat-thumb' : 'chat-thumb book-thumb'}>
            <SmartBookCover doc={doc} compact wide={doc.kind === 'article'} />
          </span>
          <span>
            <small className="trunc">{doc.title}</small>
            <strong className="trunc">{chat.title}</strong>
            <span className="muted small">
              {count} {count === 1 ? 'question' : 'questions'} · {savedAgo(chat.updatedAt)}
            </span>
          </span>
        </button>
        <button
          className="quietbutton"
          aria-label={'Options for ' + chat.title}
          onClick={() => {
            setAction('menu');
            setCurrent({ doc, chat });
            setTitle(chat.title);
            setError('');
          }}
        >
          <Ellipsis size={19} />
        </button>
      </article>
    );
  }

  return (
    <>
      {[true, false].map((pin) => {
        const group = chats.filter((c) => !!c.chat.pinned === pin);
        return group.length ? (
          <section key={String(pin)}>
            <h3 className="subhead">
              {pin ? (
                <>
                  <Pin size={14} />
                  Pinned
                </>
              ) : (
                'Recent'
              )}
            </h3>
            <div className="stack">{group.map(row)}</div>
          </section>
        ) : null;
      })}
      {!chats.length && (
        <p className="emptyN">{query ? 'No matching chats.' : 'Start a new chat to save a conversation here.'}</p>
      )}
      {current && (
        <div className="veil" onClick={() => setCurrent(null)}>
          <div
            className="popup anim-sheet"
            role="dialog"
            aria-label="Chat options"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="handle" />
            <div className="lr">
              <b className="trunc">
                {action === 'delete' ? 'Delete this chat?' : action === 'rename' ? 'Rename chat' : current.chat.title}
              </b>
              <button className="source" onClick={() => setCurrent(null)}>
                Cancel
              </button>
            </div>
            {action === 'menu' ? (
              <div className="optionsN">
                <button onClick={commit}>
                  {current.chat.pinned ? (
                    <>
                      <PinOff size={17} />
                      Unpin chat
                    </>
                  ) : (
                    <>
                      <Pin size={17} />
                      Pin chat
                    </>
                  )}
                </button>
                <button onClick={() => setAction('rename')}>
                  <Pencil size={17} />
                  Rename chat
                </button>
                <button className="red" onClick={() => setAction('delete')}>
                  <Trash2 size={17} />
                  Delete chat
                </button>
              </div>
            ) : action === 'rename' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void commit();
                }}
              >
                <input
                  autoFocus
                  required
                  maxLength={100}
                  aria-label="Chat name"
                  className="fieldN"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <button className="pill solid keep" disabled={!title.trim()}>
                  Save
                </button>
              </form>
            ) : (
              <>
                <p className="muted">This will permanently remove “{current.chat.title}” and its messages.</p>
                <button className="red keep pill" onClick={commit}>
                  Confirm deletion
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        </div>
      )}
    </>
  );
}
