import type { AiChatMessage, AiConfig, AiProviderId, AiSummary, PapyrusDocument } from './types';

export interface AiProviderPreset {
  id: AiProviderId;
  name: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  badge: string;
  keyHint: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderId, AiProviderPreset> = {
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'google/gemini-2.0-flash-exp:free',
    suggestedModels: [
      'google/gemini-2.0-flash-exp:free',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat-v3-0324:free',
      'anthropic/claude-3.5-sonnet'
    ],
    badge: '1 Key · Any Model + Free Tiers',
    keyHint: 'sk-or-v1-...'
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro'],
    badge: 'Generous Free Tier (AI Studio)',
    keyHint: 'AIzaSy...'
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen-qwq-32b'],
    badge: 'Ultra-Fast Free Tier',
    keyHint: 'gsk_...'
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    badge: 'Direct API Key',
    keyHint: 'sk-...'
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-3-5-haiku-latest',
    suggestedModels: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    badge: 'Direct API Key',
    keyHint: 'sk-ant-...'
  },
  custom: {
    id: 'custom',
    name: 'Custom Endpoint',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: [],
    badge: 'Any OpenAI-Compatible URL',
    keyHint: 'API key (optional for local)'
  }
};

/**
 * Extracts a compact, relevant text window from the current document for AI context.
 * For articles/threads, includes full text + top comments. For large books/PDFs, focuses on the current chapter/page window.
 */
export function buildDocumentContext(doc: PapyrusDocument): string {
  const parts: string[] = [
    `Title: ${doc.title}`,
    `Author: ${doc.author}`,
    `Source: ${doc.platform.toUpperCase()}${doc.sourceUrl ? ` (${doc.sourceUrl})` : ''}`
  ];

  if (doc.kind === 'article') {
    const body = doc.chapters
      .flatMap((c) => c.paragraphs.map((p) => p.text))
      .join('\n\n');
    parts.push('--- ARTICLE CONTENT ---', body.slice(0, 26000));

    if (doc.comments && doc.comments.length > 0) {
      const commentText = doc.comments
        .slice(0, 18)
        .map((c) => `[${c.author}${c.points ? ` · ${c.points}` : ''}]: ${c.text}`)
        .join('\n');
      parts.push('--- TOP COMMUNITY COMMENTS ---', commentText.slice(0, 10000));
    }
  } else {
    // EPUB or PDF: include current chapter/page and neighbors so Q&A stays spoiler-free and concise
    const start = Math.max(0, doc.currentChapter - 1);
    const end = Math.min(doc.chapters.length - 1, doc.currentChapter + 1);
    const sectionText = doc.chapters
      .slice(start, end + 1)
      .map((ch) => `## ${ch.number}: ${ch.title}\n` + ch.paragraphs.map((p) => p.text).join('\n\n'))
      .join('\n\n');
    parts.push(
      `--- CURRENT READING SECTION (${doc.kind.toUpperCase()}, Page ${doc.currentPage + 1}/${doc.totalPages}) ---`,
      sectionText.slice(0, 26000)
    );
  }

  return parts.join('\n\n');
}

async function callLlm(
  config: AiConfig,
  systemPrompt: string,
  messages: { role: 'user' | 'assistant'; content: string }[]
): Promise<string> {
  const apiKey = config.apiKey.trim();
  if (!apiKey && config.provider !== 'custom') {
    throw new Error(`Add your ${AI_PROVIDER_PRESETS[config.provider].name} API key in Settings first.`);
  }

  const preset = AI_PROVIDER_PRESETS[config.provider];
  const model = config.model.trim() || preset.defaultModel;

  // Anthropic native Messages API (supports browser CORS via anthropic-dangerous-direct-browser-access)
  if (config.provider === 'anthropic') {
    const res = await fetch(preset.baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic error (${res.status}): ${errText.slice(0, 180) || res.statusText}`);
    }
    const data = await res.json();
    return data?.content?.[0]?.text?.trim() || 'No response received.';
  }

  // OpenAI-compatible Chat Completions (OpenRouter, Gemini, Groq, OpenAI, Custom)
  const url = config.provider === 'custom' ? config.customBaseUrl.trim() : preset.baseUrl;
  if (!url) {
    throw new Error('Set a Custom Endpoint URL in Settings.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'https://papyrus.app';
    headers['X-Title'] = 'Papyrus Reader';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.35,
      messages: [{ role: 'system', content: systemPrompt }, ...messages]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${preset.name} error (${res.status}): ${errText.slice(0, 180) || res.statusText}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('Provider returned an empty response.');
  return String(content).trim();
}

export async function generateDocumentSummary(
  doc: PapyrusDocument,
  config: AiConfig
): Promise<AiSummary> {
  const context = buildDocumentContext(doc);
  const systemPrompt =
    'You are Papyrus, a concise, sharp reading companion. Summarize the provided text clearly. Return STRICT JSON only with keys "tldr" (1–2 crisp sentences) and "bullets" (array of 3–5 concise takeaway strings). No markdown fences.';

  const raw = await callLlm(config, systemPrompt, [
    { role: 'user', content: `Summarize this document:\n\n${context}` }
  ]);

  let tldr = raw;
  let bullets: string[] = [];

  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    if (typeof parsed.tldr === 'string') tldr = parsed.tldr;
    if (Array.isArray(parsed.bullets)) {
      bullets = parsed.bullets.map((b: unknown) => String(b)).filter(Boolean);
    }
  } catch {
    // Graceful fallback if model replies in plain markdown
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    tldr = lines[0]?.replace(/^[-*•]\s*/, '') || raw;
    bullets = lines
      .slice(1)
      .filter((l) => /^[-*•\d]/.test(l))
      .map((l) => l.replace(/^[-*•\d.)]+\s*/, ''))
      .slice(0, 5);
  }

  return {
    tldr,
    bullets,
    modelUsed: `${AI_PROVIDER_PRESETS[config.provider].name} · ${config.model || AI_PROVIDER_PRESETS[config.provider].defaultModel}`,
    createdAt: Date.now()
  };
}

export async function askDocumentAi(
  doc: PapyrusDocument,
  history: AiChatMessage[],
  question: string,
  config: AiConfig
): Promise<string> {
  const context = buildDocumentContext(doc);
  const systemPrompt =
    'You are Papyrus, an insightful personal reading assistant. Answer the user’s questions grounded faithfully in the provided document (and its community comments if present). Keep answers clear, direct, and well-structured for mobile reading.';

  const prior = history.slice(-6).map((m) => ({
    role: m.role,
    content: m.content
  }));

  return callLlm(config, systemPrompt, [
    {
      role: 'user',
      content: `Reference document:\n${context}\n\nKeep this document in mind for our conversation.`
    },
    { role: 'assistant', content: 'Ready — ask me anything about this piece.' },
    ...prior,
    { role: 'user', content: question }
  ]);
}
