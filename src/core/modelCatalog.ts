import { FREE_GEMMA } from './aiClient';

export interface ModelOption {
  id: string;
  name: string;
  free: boolean;
  rate?: string;
}

// The order here doubles as the shortlist when the live catalog is available.
export const picks: ModelOption[] = [
  { id: 'openrouter/free', name: 'Free Models Router', free: true },
  { id: 'deepseek/deepseek-v4-flash', name: 'DeepSeek V4 Flash', free: false },
  { id: FREE_GEMMA, name: 'Gemma 4 31B', free: true },
  { id: 'qwen/qwen3.7-flash', name: 'Qwen3.7 Flash', free: false },
  { id: 'z-ai/glm-5.3:free', name: 'GLM 5.3', free: true },
  { id: 'google/gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite', free: false },
  { id: 'google/gemma-4-26b-a4b-it:free', name: 'Gemma 4 26B A4B', free: true },
  { id: 'qwen/qwen4-35b-a3b', name: 'Qwen4 35B A3B', free: false },
  { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL', free: true },
  { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', free: false },
  { id: 'google/gemma-4-31b-it', name: 'Gemma 4 31B', free: false },
  { id: 'google/gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', free: false },
  { id: 'mistralai/mistral-small-2603', name: 'Mistral Small 4', free: false },
  { id: 'openai/gpt-5.4-nano', name: 'GPT-5.4 Nano', free: false }
];

const key = 'papyrus:model-catalog:v1';
const price = (amount: number) => '$' + Number((amount * 1e6).toPrecision(4));

interface Entry {
  id: string;
  name: string;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: { prompt?: string; completion?: string; request?: string };
}

export function savedCatalog(): ModelOption[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(saved) && saved.length && saved.every(m => typeof m?.id === 'string' && typeof m.name === 'string')) return saved;
  } catch { /* Private browsing may disable local storage. */ }
  return picks;
}

/** Public catalog, fetched on demand without a key or any reading data. */
export async function loadCatalog(signal: AbortSignal) {
  const response = await fetch('https://openrouter.ai/api/v1/models', { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Catalog unavailable');
  const { data }: { data: Entry[] } = await response.json();
  const models: ModelOption[] = [];
  for (const { id, name, architecture, pricing } of data) {
    if (!id || !name || id.endsWith(':batch') || id.startsWith('~') || /toolcall|embedding|moderation/i.test(id)) continue;
    if (!architecture?.input_modalities?.includes('text') || !architecture.output_modalities?.includes('text')) continue;
    const input = Number(pricing?.prompt);
    const output = Number(pricing?.completion);
    if (![input, output].every(n => Number.isFinite(n) && n >= 0) || Number(pricing?.request || 0) !== 0) continue;
    const free = input + output === 0;
    if (free && !id.endsWith(':free') && id !== 'openrouter/free') continue;
    models.push({ id, name: name.replace(/\s*\(free\)$/i, ''), free, rate: free ? undefined : price(input) + ' / ' + price(output) });
  }
  if (!models.length) throw new Error('Empty catalog');
  models.sort((a, b) => a.name.localeCompare(b.name));
  try { localStorage.setItem(key, JSON.stringify(models)); } catch { /* The live list still works. */ }
  return models;
}
