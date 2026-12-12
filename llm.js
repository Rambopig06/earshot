// Model access. Free options only: Gemini free tier, Groq free tier,
// OpenRouter models ending in ":free", or an open-weight model on your own computer (Ollama).
// The key never leaves the browser except in the request to the provider you picked.

import { mockChat } from './mock.js';

export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini (free tier key)',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    keyUrl: 'https://aistudio.google.com/apikey',
    kind: 'gemini',
    needsKey: true,
    note: 'Free tier: no billing account. Google may use free-tier prompts to improve its products, so mask personal data.',
  },
  groq: {
    label: 'Groq (free tier key)',
    base: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    kind: 'openai',
    needsKey: true,
    note: 'Free tier has small per-minute token limits. Long transcripts may need a pause between calls.',
  },
  openrouter: {
    label: 'OpenRouter (only models ending in ":free")',
    base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    kind: 'openai',
    needsKey: true,
    filter: (id) => id.endsWith(':free'),
    note: 'Only free model ids are listed, so no credits are spent.',
  },
  ollama: {
    label: 'Ollama on this computer (open-weight, nothing leaves your machine)',
    base: 'http://localhost:11434/v1',
    kind: 'openai',
    needsKey: false,
    note: 'Start Ollama with OLLAMA_ORIGINS set to this page\'s address so the browser may call it.',
  },
};

if (new URLSearchParams(location.search).has('mock')) {
  PROVIDERS.mock = { label: 'Mock (developer test, no model)', kind: 'mock', needsKey: false, note: 'Canned answers for testing the screens.' };
}

const CFG = 'earshot.cfg';
const KEY = (p) => 'earshot.key.' + p;

export function getConfig() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(CFG) || '{}'); } catch { c = {}; }
  const provider = PROVIDERS[c.provider] ? c.provider : 'gemini';
  const key = sessionStorage.getItem(KEY(provider)) || localStorage.getItem(KEY(provider)) || '';
  return { provider, model: c.model || '', base: c.base || PROVIDERS[provider].base || '', key, remember: !!localStorage.getItem(KEY(provider)) };
}

export function saveConfig({ provider, model, base, key, remember }) {
  localStorage.setItem(CFG, JSON.stringify({ provider, model, base }));
  sessionStorage.removeItem(KEY(provider));
  localStorage.removeItem(KEY(provider));
  if (key) (remember ? localStorage : sessionStorage).setItem(KEY(provider), key);
}

export function forgetKeys() {
  for (const p of Object.keys(PROVIDERS)) { sessionStorage.removeItem(KEY(p)); localStorage.removeItem(KEY(p)); }
}

export function isReady(cfg) {
  const p = PROVIDERS[cfg.provider];
  return !!p && !!cfg.model && (!p.needsKey || !!cfg.key);
}

export async function listModels(cfg) {
  const p = PROVIDERS[cfg.provider];
  if (p.kind === 'mock') return ['mock-model'];
  if (p.kind === 'gemini') {
    const r = await fetch(`${cfg.base}/models?pageSize=200`, { headers: { 'x-goog-api-key': cfg.key } });
    if (!r.ok) throw new Error(await errText(r));
    const j = await r.json();
    const skip = /embed|image|imagen|tts|audio|live|veo|aqa|robotics|computer-use|native|antigravity|deep-research|lyria|banana|transcribe|customtools|omni/i;
    return (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && !skip.test(m.name))
      .map((m) => m.name.replace(/^models\//, ''))
      .sort((a, b) => rank(a) - rank(b) || version(b) - version(a) || a.localeCompare(b));
  }
  const r = await fetch(`${cfg.base}/models`, { headers: cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {} });
  if (!r.ok) throw new Error(await errText(r));
  const j = await r.json();
  let ids = (j.data || []).map((m) => m.id).filter((id) => !/whisper|tts|guard|embed|vision-preview/i.test(id));
  if (p.filter) ids = ids.filter(p.filter);
  return ids.sort();
}

// Google retires old model ids for new keys, so prefer the maintained alias,
// then the newest stable "flash", then everything else.
function rank(name) {
  if (name === 'gemini-flash-latest') return 0;
  if (/preview|exp/.test(name)) return 5;
  if (/flash-lite/.test(name)) return 2;
  if (/flash/.test(name)) return 1;
  if (/gemma/.test(name)) return 4;
  return 3;
}
const version = (name) => parseFloat((name.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);

async function errText(r) {
  let t = '';
  try { t = await r.text(); } catch {}
  try { const j = JSON.parse(t); t = j.error?.message || j.message || t; } catch {}
  return `${r.status} ${t}`.slice(0, 400);
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// One JSON-returning model call, with retries for rate limits.
export async function chatJSON(cfg, { system, user, step }, hooks = {}) {
  const p = PROVIDERS[cfg.provider];
  const t0 = performance.now();
  if (p.kind === 'mock') {
    await sleep(350);
    const data = mockChat(step, user);
    const entry = { step, provider: 'mock', model: 'mock-model', inTok: 0, outTok: 0, ms: performance.now() - t0 };
    hooks.onLog?.(entry);
    return data;
  }
  const waits = [8, 20, 45];
  for (let attempt = 0; ; attempt++) {
    const res = p.kind === 'gemini' ? await callGemini(cfg, system, user) : await callOpenAI(cfg, system, user);
    if (res.ok) {
      const entry = { step, provider: cfg.provider, model: cfg.model, inTok: res.inTok, outTok: res.outTok, ms: performance.now() - t0 };
      hooks.onLog?.(entry);
      return parseJSON(res.text);
    }
    const retryable = res.status === 429 || res.status === 503 || res.status === 500;
    if (!retryable || attempt >= waits.length) throw new Error(res.error);
    const wait = res.retryAfter || waits[attempt];
    hooks.onWait?.(wait, res.status);
    await sleep(wait * 1000);
  }
}

async function callGemini(cfg, system, user) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
  };
  const r = await fetch(`${cfg.base}/models/${encodeURIComponent(cfg.model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
    body: JSON.stringify(body),
  });
  if (!r.ok) return { ok: false, status: r.status, error: await errText(r), retryAfter: +r.headers.get('retry-after') || 0 };
  const j = await r.json();
  if (j.promptFeedback?.blockReason) return { ok: false, status: 400, error: 'Blocked by the provider: ' + j.promptFeedback.blockReason };
  const text = (j.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || '').join('');
  const u = j.usageMetadata || {};
  return { ok: true, text, inTok: u.promptTokenCount || 0, outTok: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
}

async function callOpenAI(cfg, system, user, jsonMode = true) {
  const body = {
    model: cfg.model,
    temperature: 0.2,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  };
  if (jsonMode) body.response_format = { type: 'json_object' };
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.key) headers.Authorization = `Bearer ${cfg.key}`;
  const r = await fetch(`${cfg.base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!r.ok) {
    const error = await errText(r);
    if (jsonMode && r.status === 400 && /response_format|json/i.test(error)) return callOpenAI(cfg, system, user, false);
    return { ok: false, status: r.status, error, retryAfter: +r.headers.get('retry-after') || 0 };
  }
  const j = await r.json();
  const u = j.usage || {};
  return { ok: true, text: j.choices?.[0]?.message?.content || '', inTok: u.prompt_tokens || 0, outTok: u.completion_tokens || 0 };
}

export function parseJSON(text) {
  const t = String(text || '').trim();
  try { return JSON.parse(t); } catch {}
  const fenced = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(fenced); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  throw new Error('The model did not return valid JSON. Try again or pick another model.');
}
