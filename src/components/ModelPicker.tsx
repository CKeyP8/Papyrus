import { useEffect, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { loadCatalog, picks, savedCatalog } from '../core/modelCatalog';
import type { ThemePalette } from '../core/themes';

interface Props {
  value: string;
  theme: ThemePalette;
  onChange: (id: string) => void;
}

export function ModelPicker({ value, theme, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState(savedCatalog);
  const [status, setStatus] = useState<'loading' | 'live' | 'saved'>('loading');
  const [group, setGroup] = useState<'Picks' | 'Free' | 'Paid'>('Picks');
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 9000);
    setStatus('loading');
    loadCatalog(controller.signal).then((list) => {
      if (active) {
        setModels(list);
        setStatus('live');
      }
    }).catch(() => { if (active) setStatus('saved'); });
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [open, refresh]);

  const selected = models.find(m => m.id === value);
  const query = search.trim().toLowerCase();
  const choices = group === 'Picks' && !query
    ? picks.flatMap(p => models.filter(m => m.id === p.id))
    : models.filter(m => (group === 'Picks' || m.free === (group === 'Free')) &&
        (m.name + ' ' + m.id).toLowerCase().includes(query));
  return (
    <div className="mt-2 rounded-2xl border overflow-hidden" style={{ borderColor: theme.border, background: theme.bg }}>
      <button type="button" aria-label="Choose OpenRouter model" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex items-center justify-between w-full text-left px-3 py-2.5 gap-2">
        <div className="min-w-0">
          <span className="block text-[11px] font-semibold" style={{ color: theme.accent }}>Choose model</span>
          <span className="block truncate text-[13px] font-semibold" style={{ color: theme.text }}>
            {selected?.name || value || 'Default'}{selected && (selected.free ? ' · Free' : ' · Paid')}
          </span>
        </div>
        <ChevronDown size={17} className={open ? 'rotate-180' : ''} style={{ color: theme.accent }} />
      </button>
      {open && <div className="px-2 pb-2">
        <div className="grid grid-cols-3 gap-1 rounded-xl p-1" style={{ background: theme.surface }}>
          {(['Picks', 'Free', 'Paid'] as const).map(tab => (
            <button type="button" key={tab} className="rounded-lg text-xs font-semibold py-2" aria-pressed={group === tab}
              style={{ background: group === tab ? theme.card : 'transparent', color: group === tab ? theme.accent : theme.muted }}
              onClick={() => { setGroup(tab); setSearch(''); }}>{tab}</button>
          ))}
        </div>
        <input type="search" placeholder={group === 'Picks' ? 'Search all models' : 'Search ' + group.toLowerCase() + ' models'}
          autoCorrect="off" autoCapitalize="none" aria-label="Search models" value={search} onChange={e => setSearch(e.target.value)}
          className="mt-2 rounded-xl w-full px-3 py-2 text-base" style={{ background: theme.surface, color: theme.text }} />
        <div className="text-[11px] leading-relaxed px-1 py-2" style={{ color: theme.muted }} role="status">
          {status === 'loading' ? 'Checking OpenRouter…' : status === 'saved' ? <>
            Saved list. Prices and availability may change.{' '}
            <button type="button" style={{ color: theme.accent }} onClick={() => setRefresh(n => n + 1)}>Refresh</button>
          </> : 'OpenRouter · ' + choices.length + ' models'}
          <div>USD per million tokens, input / output. Rates vary by provider. Free models have usage limits.</div>
        </div>
        <div key={group + query} className="max-h-64 overflow-y-auto overscroll-contain">
          {choices.map(m => <button type="button" key={m.id} aria-pressed={value === m.id}
            className="block text-left p-2.5 rounded-xl w-full" style={{ background: value === m.id ? theme.accentSoft : 'transparent' }}
            onClick={() => { onChange(m.id); setOpen(false); setSearch(''); }}>
            <span className="flex items-center gap-1 text-[12px] font-semibold" style={{ color: theme.text }}>
              {value === m.id && <Check size={13} color={theme.accent} className="shrink-0" />}
              <span className="flex-1 min-w-0 break-words">{m.name}</span>
              <span className="shrink-0 text-[11px]" style={{ color: theme.accent }}>{m.free ? 'Free' : m.rate || 'Paid'}</span>
            </span>
            <span className="text-[10.5px] break-all" style={{ color: theme.muted }}>{m.id}</span>
            {group === 'Picks' && !query && ['openrouter/free', 'deepseek/deepseek-v4-flash'].includes(m.id) && (
              <span className="block text-[11px] mt-0.5" style={{ color: theme.accent }}>
                {m.free ? 'Automatically picks an available free model' : 'Value pick for translations and summaries'}
              </span>
            )}
          </button>)}
          {!choices.length && <p className="p-2 text-xs" style={{ color: theme.text }}>No matches. You can also enter the model ID manually.</p>}
        </div>
      </div>}
    </div>
  );
}
