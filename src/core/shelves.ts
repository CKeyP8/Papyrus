import { create } from 'zustand';
import { storageAdapter } from '../platform/storage';

export interface Collection {
  id: string;
  name: string;
  items: string[];
}
export interface Shelves {
  favourites: string[];
  collections: Collection[];
}
interface LibraryState extends Shelves {
  selection: string | null;
  sheet: null | 'collections' | 'new' | { edit: string } | { item: string };
  select: (id: string | null) => void;
  open: (dialog: LibraryState['sheet']) => void;
  toggleFavourite: (id: string) => void;
  toggleItem: (collection: string, item: string) => void;
  save: (collection: Collection) => void;
  remove: (id: string) => void;
  forget: (item: string) => void;
  error: string;
}
export function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
export const useShelves = create<LibraryState>((set, get) => {
  const update = (changes: Partial<Shelves>) => {
    const { favourites, collections } = get();
    const data = { favourites, collections, ...changes };
    set({ ...data, error: '' });
    storageAdapter
      .saveShelves(data)
      .catch(() => set({ error: 'Changes could not be saved on this device.' }));
  };
  return {
    favourites: [],
    collections: [],
    selection: null,
    sheet: null,
    error: '',
    select: (selection) => set({ selection, sheet: null }),
    open: (sheet) => set({ sheet }),
    toggleFavourite: (id) => update({ favourites: toggle(get().favourites, id) }),
    toggleItem: (id, item) =>
      update({
        collections: get().collections.map((c) => (c.id === id ? { ...c, items: toggle(c.items, item) } : c))
      }),
    save: (entry) => {
      const all = get().collections;
      update({
        collections: all.some((c) => c.id === entry.id)
          ? all.map((c) => (c.id === entry.id ? entry : c))
          : [...all, entry]
      });
    },
    remove: (id) => {
      update({ collections: get().collections.filter((c) => c.id !== id) });
      if (get().selection === id) set({ selection: null });
    },
    forget: (item) =>
      update({
        favourites: get().favourites.filter((x) => x !== item),
        collections: get().collections.map((c) => ({ ...c, items: c.items.filter((x) => x !== item) }))
      })
  };
});

// If a previous deletion was interrupted, discard any orphaned references on startup.
export function restoreShelves(saved: Shelves | undefined, ids: Set<string>) {
  if (!saved) return;
  const keep = (id: string) => ids.has(id);
  useShelves.setState({
    favourites: saved.favourites.filter(keep),
    collections: saved.collections.map((c) => ({ ...c, items: c.items.filter(keep) }))
  });
}
