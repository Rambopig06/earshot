// The agent: three model calls around two founder checkpoints.
//   1. extract   (one call per interview)  -> observations with verbatim quotes
//   -- code checks every quote against the transcript (verify.js)
//   2. synthesize (one call)               -> themes that cite observation ids
//   -- CHECKPOINT 1: founder keeps / edits / drops themes and makes the call
//   3. write     (one call)                -> headline, next questions, follow-up drafts
//   -- CHECKPOINT 2: founder approves each follow-up before it can be copied

import { chatJSON } from './llm.js';
import { verifyQuote } from './verify.js';

export const KINDS = ['pain', 'workaround', 'cost', 'tool', 'budget', 'objection', 'context'];
export const EFFECTS = ['supports', 'contradicts', 'mixed', 'new'];

// ---------- privacy ----------
export function redact(text, names = []) {
  let t = String(text || '');
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');
  t = t.replace(/https?:\/\/\S+|www\.\S+/g, '[link]');
  t = t.replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => ((m.match(/\d/g) || []).length >= 9 ? '[phone]' : m));
  for (const n of names) {
    const name = n.trim();
    if (name.length < 2) continue;
    t = t.replace(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '[name]');
  }
  return t;
}

// ---------- 1. extract ----------
const SYSTEM_EXTRACT = `You help an early-stage founder make sense of one customer discovery interview.
Pull out what the INTERVIEWEE said that matters for the founder's hypothesis.

Rules:
- Evidence comes only from the interviewee. Never use the interviewer's lines as evidence.
- "quote" is copied character for character from the transcript: one continuous passage of 6 to 40 words. No ellipses, no joining two places, no fixing grammar.
- Past behaviour beats opinion. Prefer what they did, how often, what it cost them, what they use or pay for today.
- Record evidence AGAINST the hypothesis as carefully as evidence for it.
- If they describe a different problem than the hypothesis, keep it with hypothesis = "unrelated".
- 4 to 10 observations. Fewer is fine for a short interview. Do not pad.

kind is one of:
pain (a problem they live with), workaround (what they do about it today), cost (time, money or stress it costs, with numbers if said), tool (a product or method they use or tried), budget (anything about paying or who decides to pay), objection (a reason they would not adopt something), context (facts about their situation that change how to read the rest).

weight: strong = specific past behaviour with a frequency, number or cost; medium = specific but one-off; weak = opinion or hypothetical.

Return only JSON:
{"who": "one neutral sentence on the interviewee's role and situation, no names",
 "observations": [{"kind": "...", "summary": "max 18 words, plain language", "quote": "...", "hypothesis": "supports|contradicts|unrelated", "weight": "strong|medium|weak"}]}`;

export async function extractInterview(cfg, ctx, iv, index, hooks) {
  const id = `I${index + 1}`;
  const user = `Founder's hypothesis: ${ctx.hypothesis}
People interviewed: ${ctx.segment || '(not given)'}
Interview: ${id}

TRANSCRIPT START
${iv.text}
TRANSCRIPT END`;
  const data = await chatJSON(cfg, { system: SYSTEM_EXTRACT, user, step: `extract ${id}` }, hooks);
  const raw = Array.isArray(data.observations) ? data.observations : [];
  const observations = raw.map((o, k) => {
    const check = verifyQuote(o.quote, iv.text);
    return {
      id: `${id}-${k + 1}`,
      interview: id,
      kind: KINDS.includes(o.kind) ? o.kind : 'context',
      summary: String(o.summary || '').slice(0, 200),
      modelQuote: String(o.quote || ''),
      quote: check.status === 'missing' ? String(o.quote || '') : check.text,
      check: check.status,
      line: check.line || null,
      start: check.start ?? null,
      end: check.end ?? null,
      hypothesis: ['supports', 'contradicts', 'unrelated'].includes(o.hypothesis) ? o.hypothesis : 'unrelated',
      weight: ['strong', 'medium', 'weak'].includes(o.weight) ? o.weight : 'medium',
    };
  });
  return { id, who: String(data.who || '').slice(0, 300), observations };
}

// ---------- 2. synthesize ----------
const SYSTEM_SYNTH = `You help a founder see patterns across several customer interviews.
You get observations that were already checked against the transcripts. Group them into themes.

Rules:
- 3 to 7 themes. Each theme cites observation ids from the list. Never invent ids.
- An observation sits in at most one theme. Leave out observations that fit nowhere.
- Keep themes that contradict the hypothesis or point to a different problem. Founders need those most.
- title: max 8 words, describes what people experience, not a solution.
- insight: 1 or 2 sentences, neutral, no hype, no advice.
- effect: "supports", "contradicts", "mixed" or "new" (a different problem than the hypothesis).
- gaps: 2 to 5 things the founder still cannot answer from these interviews.

Return only JSON:
{"themes": [{"title": "...", "insight": "...", "effect": "...", "observation_ids": ["I1-3"]}], "gaps": ["..."]}`;

export async function synthesize(cfg, ctx, extractions, hooks) {
  const usable = extractions.flatMap((e) => e.observations.filter((o) => o.check !== 'missing'));
  const lines = [];
  for (const e of extractions) {
    lines.push(`${e.id}: ${e.who}`);
    for (const o of e.observations) {
      if (o.check === 'missing') continue;
      lines.push(`  ${o.id} | ${o.kind} | ${o.hypothesis} | ${o.weight} | ${o.summary} | "${o.quote}"`);
    }
  }
  const user = `Founder's hypothesis: ${ctx.hypothesis}
People interviewed: ${ctx.segment || '(not given)'}
Interviews: ${extractions.length}

OBSERVATIONS
${lines.join('\n')}`;
  const data = await chatJSON(cfg, { system: SYSTEM_SYNTH, user, step: 'synthesize' }, hooks);
  const known = new Map(usable.map((o) => [o.id, o]));
  const used = new Set();
  const themes = [];
  for (const t of Array.isArray(data.themes) ? data.themes : []) {
    const ids = (Array.isArray(t.observation_ids) ? t.observation_ids : [])
      .map((x) => String(x).trim())
      .filter((x) => known.has(x) && !used.has(x));
    if (!ids.length) continue;
    ids.forEach((x) => used.add(x));
    themes.push({
      title: String(t.title || 'Untitled theme').slice(0, 120),
      insight: String(t.insight || '').slice(0, 600),
      effect: EFFECTS.includes(t.effect) ? t.effect : 'mixed',
      evidence: ids,
      status: 'open',
    });
  }
  const gaps = (Array.isArray(data.gaps) ? data.gaps : []).map(String).slice(0, 6);
  return { themes, gaps, unthemed: usable.filter((o) => !used.has(o.id)).map((o) => o.id) };
}

// Counted in code, not by the model.
export function reach(theme, obsById) {
  const set = new Set(theme.evidence.map((id) => obsById.get(id)?.interview).filter(Boolean));
  return [...set].sort();
}

// ---------- 3. write ----------
const SYSTEM_WRITE = `You help a founder turn reviewed interview findings into next steps.
The founder has already kept, edited or dropped themes and made a decision. Respect the founder's edits and decision. Do not argue with them and do not add new findings.

Write:
1. headline: one sentence on what the interviews showed, max 25 words, no hype.
2. so_what: for each theme index, one sentence on what it means for the founder's next interviews or experiments.
3. next_questions: 5 to 7 questions for the next interviews that close the gaps. Follow "The Mom Test": ask about past behaviour and specifics ("Tell me about the last time...", "What did you do then?", "What did that cost you?"). No hypothetical or leading questions. Never pitch a product. Each has "why": the gap it closes, max 15 words.
4. followups: one short message per interview id, max 70 words: thank them, mention one specific thing they said, ask one concrete follow-up question. Plain and warm, no flattery, no sales pitch. Address them as [name].

Return only JSON:
{"headline": "...", "so_what": [{"theme": 0, "text": "..."}], "next_questions": [{"q": "...", "why": "..."}], "followups": [{"interview": "I1", "message": "..."}]}`;

export async function writeOutputs(cfg, ctx, kept, gaps, decision, extractions, obsById, hooks) {
  const n = extractions.length;
  const blocks = kept.map((t, i) => {
    const r = reach(t, obsById);
    const quotes = t.evidence.slice(0, 4).map((id) => `    - ${obsById.get(id).interview}: "${obsById.get(id).quote}"`).join('\n');
    return `[${i}] ${t.title} (${t.effect}, heard in ${r.length} of ${n} interviews)\n    ${t.insight}\n${quotes}`;
  });
  const user = `Founder's hypothesis: ${ctx.hypothesis}
Founder's decision: ${decisionLabel(decision.choice)}${decision.note ? ' — ' + decision.note : ''}

THEMES KEPT BY THE FOUNDER
${blocks.join('\n')}

GAPS
${gaps.map((g) => '- ' + g).join('\n') || '- (none listed)'}

INTERVIEWS
${extractions.map((e) => `${e.id}: ${e.who}`).join('\n')}`;
  const data = await chatJSON(cfg, { system: SYSTEM_WRITE, user, step: 'write' }, hooks);
  const ids = new Set(extractions.map((e) => e.id));
  return {
    headline: String(data.headline || '').slice(0, 300),
    soWhat: (Array.isArray(data.so_what) ? data.so_what : [])
      .filter((x) => Number.isInteger(+x.theme) && kept[+x.theme])
      .map((x) => ({ theme: +x.theme, title: kept[+x.theme].title, text: String(x.text || '') })),
    questions: (Array.isArray(data.next_questions) ? data.next_questions : [])
      .map((x) => ({ q: String(x.q || ''), why: String(x.why || '') }))
      .filter((x) => x.q),
    followups: (Array.isArray(data.followups) ? data.followups : [])
      .filter((x) => ids.has(String(x.interview)))
      .map((x) => ({ interview: String(x.interview), message: String(x.message || ''), approved: null })),
  };
}

export function decisionLabel(c) {
  return { go: 'Keep going with this hypothesis', change: 'Change the hypothesis', more: 'Not enough evidence yet: interview more', '': '(not decided)' }[c || ''];
}

// ---------- question check (code, not model) ----------
const LEADING = [
  [/\bwould you\b/i, 'hypothetical ("would you")'],
  [/\bwill you\b/i, 'hypothetical ("will you")'],
  [/\bif (we|you had|there (was|were)|you could)\b/i, 'hypothetical ("if ...")'],
  [/\bhow much would\b/i, 'asks for a price guess'],
  [/\b(do|did) you (like|love|enjoy)\b/i, 'asks for an opinion'],
  [/\b(don't|wouldn't|isn't|aren't|doesn't) (you|it|that|this)\b/i, 'leading'],
  [/\b(our|my) (app|product|tool|solution|startup)\b/i, 'mentions your product'],
  [/\bin the future\b/i, 'about the future, not the past'],
];
export function lintQuestion(q) {
  return LEADING.filter(([re]) => re.test(q)).map(([, why]) => why);
}

// ---------- brief (assembled in code; quotes are the transcript's own words) ----------
export function buildBrief(s) {
  const obsById = new Map(s.extractions.flatMap((e) => e.observations).map((o) => [o.id, o]));
  const n = s.extractions.length;
  const kept = s.themes.filter((t) => t.status === 'kept');
  const dropped = s.themes.filter((t) => t.status === 'dropped');
  const out = [];
  const date = new Date().toISOString().slice(0, 10);
  out.push(`# Interview synthesis (${date})`, '');
  out.push(`Hypothesis: ${s.hypothesis}`);
  if (s.segment) out.push(`People interviewed: ${s.segment}`);
  out.push(`Interviews: ${n}`, '');
  if (s.outputs?.headline) out.push('## In one sentence', '', s.outputs.headline, '');
  out.push('## Founder decision', '', `${decisionLabel(s.decision.choice)}${s.decision.note ? ': ' + s.decision.note : ''}`, '');
  out.push('## What we heard', '');
  kept.forEach((t, i) => {
    const r = reach(t, obsById);
    out.push(`### ${i + 1}. ${t.title}`, '');
    out.push(`${t.effect} · heard in ${r.length} of ${n} interviews (${r.join(', ')})${t.byFounder ? ' · added by the founder from evidence the agent left out' : ''}`, '');
    if (t.insight) out.push(t.insight, '');
    for (const id of t.evidence) {
      const o = obsById.get(id);
      if (!o) continue;
      out.push(`> "${o.quote}"  `, `> ${o.interview}, line ${o.line ?? '?'}${o.check === 'close' ? ' (wording matched 80%+)' : ''}`, '');
    }
    const sw = s.outputs?.soWhat?.find((x) => x.theme === i);
    if (sw) out.push(`So what: ${sw.text}`, '');
  });
  if (s.gaps.length) out.push('## What we still do not know', '', ...s.gaps.map((g) => `- ${g}`), '');
  if (s.outputs?.questions?.length) {
    out.push('## Next interview script', '');
    s.outputs.questions.forEach((x, i) => out.push(`${i + 1}. ${x.q}${x.why ? `  \n   (${x.why})` : ''}`));
    out.push('');
  }
  if (dropped.length) out.push('## Dropped during review', '', ...dropped.map((t) => `- ${t.title}`), '');
  const all = [...obsById.values()];
  const c = (st) => all.filter((o) => o.check === st).length;
  out.push('## How this was made', '');
  out.push(`- Earshot read ${n} interviews with ${s.ranWith || 'a free model'} and proposed ${all.length} observations.`);
  out.push(`- Quote check (code, no model): ${c('exact')} exact, ${c('close')} close, ${c('missing')} not found in the transcript and left out.`);
  out.push(`- The founder kept ${kept.length} of ${s.themes.length} themes and made the decision above. The agent did not decide.`);
  out.push('- Personal details (emails, phone numbers, links, listed names) were masked before any text was sent to the model.');
  return out.join('\n');
}
