import { PROVIDERS, getConfig, saveConfig, forgetKeys, isReady, listModels } from './llm.js';
import { redact, extractInterview, synthesize, writeOutputs, reach, lintQuestion, buildBrief, EFFECTS } from './agent.js';
import { SAMPLE } from './samples.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const words = (t) => (String(t || '').match(/\S+/g) || []).length;
const fmt = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const clone = (x) => JSON.parse(JSON.stringify(x));

let S = blank();
function blank() {
  return {
    hypothesis: '', segment: '', interviews: [], extractions: [], agentThemes: [], themes: [], gaps: [], unthemed: [],
    decision: { choice: '', note: '' }, outputs: null, log: [], timing: { agentMs: 0, reviewStart: 0, reviewMs: 0 },
    ranWith: '', created: '', replay: null, reached: 1,
  };
}
const obsMap = () => new Map(S.extractions.flatMap((e) => e.observations).map((o) => [o.id, o]));

// ---------------- steps ----------------
let current = 1;
function showStep(n) {
  current = n;
  [1, 2, 3, 4].forEach((i) => $('#s' + i).classList.toggle('hidden', i !== n));
  if (n === 3 && !S.timing.reviewStart) S.timing.reviewStart = performance.now();
  updateNav();
  window.scrollTo({ top: 0 });
}
function updateNav() {
  $$('#steps button').forEach((b) => {
    const n = +b.dataset.step;
    b.classList.toggle('on', n === current);
    b.classList.toggle('done', n < S.reached || (n === 4 && !!S.outputs));
    b.disabled = n > S.reached;
  });
}
$$('#steps button').forEach((b) => (b.onclick = () => {
  const n = +b.dataset.step;
  if (n === 3) renderReview();
  if (n === 4) renderOutputs();
  showStep(n);
}));

// ---------------- step 1: interviews ----------------
let draft = [{ label: '', text: '' }, { label: '', text: '' }];
function renderInterviews() {
  const box = $('#interviews');
  box.innerHTML = '';
  draft.forEach((iv, i) => {
    const el = document.createElement('div');
    el.className = 'iv';
    el.innerHTML = `<div class="head"><span>I${i + 1}</span><input class="lab" placeholder="Short label, e.g. café owner, 5 staff" value="${esc(iv.label)}"><button type="button" class="ghost rm">Remove</button></div>
      <textarea class="txt" placeholder="Paste the transcript or your notes here">${esc(iv.text)}</textarea><div class="meta"></div>`;
    const meta = () => { const w = words(iv.text); $('.meta', el).textContent = w ? `${w} words` : ''; };
    $('.lab', el).oninput = (e) => { iv.label = e.target.value; };
    $('.txt', el).oninput = (e) => { iv.text = e.target.value; meta(); };
    $('.rm', el).onclick = () => { draft.splice(i, 1); if (!draft.length) draft.push({ label: '', text: '' }); renderInterviews(); };
    meta();
    box.appendChild(el);
  });
}
$('#addInterview').onclick = () => { draft.push({ label: '', text: '' }); renderInterviews(); };
$('#files').onchange = async (e) => {
  const files = [...e.target.files];
  draft = draft.filter((d) => d.text.trim());
  for (const f of files) draft.push({ label: f.name.replace(/\.(txt|md)$/i, ''), text: await f.text() });
  if (!draft.length) draft.push({ label: '', text: '' });
  e.target.value = '';
  renderInterviews();
};
$('#loadSample').onclick = () => {
  $('#hyp').value = SAMPLE.hypothesis;
  $('#segment').value = SAMPLE.segment;
  $('#names').value = SAMPLE.names;
  $('#redact').checked = true;
  draft = SAMPLE.interviews.map((x) => ({ ...x }));
  renderInterviews();
  say($('#s1msg'), 'Sample loaded: 4 fictional interviews. Press "Run the agent".');
};

function say(el, text, isErr = false) { el.textContent = text; el.className = 'msg' + (isErr ? ' err' : ''); }

// ---------------- step 2: agent run ----------------
const MASK = /\[(email|phone|link|name)\]/g;
$('#run').onclick = run;
async function run() {
  const msg = $('#s1msg');
  const hypothesis = $('#hyp').value.trim();
  const segment = $('#segment').value.trim();
  const ivs = draft.filter((x) => x.text.trim());
  if (!hypothesis) return say(msg, 'Write your hypothesis first. Earshot sorts the evidence for and against it.', true);
  if (!ivs.length) return say(msg, 'Add at least one interview.', true);
  if (ivs.some((x) => words(x.text) < 40)) return say(msg, 'One interview has fewer than 40 words. Add more text or remove it.', true);
  const cfg = getConfig();
  if (!isReady(cfg)) return openSettings('Pick a free model first, and paste a key if the provider needs one.');
  say(msg, '');

  const names = $('#names').value.split(',').map((x) => x.trim()).filter(Boolean);
  const doMask = $('#redact').checked;
  S = blank();
  S.hypothesis = hypothesis;
  S.segment = segment;
  S.created = new Date().toISOString();
  let masked = 0;
  S.interviews = ivs.map((x, i) => {
    const text = doMask ? redact(x.text, names) : x.text;
    masked += (text.match(MASK) || []).length - (x.text.match(MASK) || []).length;
    return { id: `I${i + 1}`, label: x.label.trim() || `Interview ${i + 1}`, text };
  });
  S.ranWith = `${PROVIDERS[cfg.provider].label.split(' (')[0]} · ${cfg.model}`;
  S.reached = 2;
  showStep(2);
  $('#progress').innerHTML = '';
  $('#toReview').disabled = true;
  say($('#s2msg'), '');

  const t0 = performance.now();
  const hooks = { onLog: (e) => S.log.push(e) };
  let item = null;
  try {
    if (doMask) addItem(`Masked ${masked} personal detail${masked === 1 ? '' : 's'} before sending anything`, 'ok');
    for (let i = 0; i < S.interviews.length; i++) {
      const iv = S.interviews[i];
      item = addItem(`Reading ${iv.id} · ${iv.label}`);
      hooks.onWait = (s, code) => detail(item, `Provider busy (${code}). Waiting ${s} s, then trying again.`);
      const ex = await extractInterview(cfg, S, iv, i, hooks);
      S.extractions.push(ex);
      const c = count(ex.observations);
      finish(item, `${ex.observations.length} observations. Quote check: ${c.exact} exact, ${c.close} close, ${c.missing} not found (left out).`);
    }
    item = addItem('Looking for patterns across interviews');
    hooks.onWait = (s, code) => detail(item, `Provider busy (${code}). Waiting ${s} s, then trying again.`);
    const syn = await synthesize(cfg, S, S.extractions, hooks);
    if (!syn.themes.length) throw new Error('The model returned no usable themes. Run again or pick a larger model.');
    S.agentThemes = clone(syn.themes);
    S.themes = syn.themes;
    S.gaps = syn.gaps;
    S.unthemed = syn.unthemed;
    finish(item, `${S.themes.length} themes, ${S.gaps.length} open questions.`);
    S.timing.agentMs = performance.now() - t0;
    addItem(`Stopped for your review. Agent time: ${fmt(S.timing.agentMs)}.`, 'ok');
    S.reached = 3;
    $('#toReview').disabled = false;
    updateNav();
  } catch (e) {
    if (item) fail(item, e.message);
    say($('#s2msg'), 'The run stopped. Check the model settings, then go back to step 1 and run again.', true);
  }
}
function count(obs) {
  return { exact: obs.filter((o) => o.check === 'exact').length, close: obs.filter((o) => o.check === 'close').length, missing: obs.filter((o) => o.check === 'missing').length };
}
function addItem(text, state = 'run') {
  const li = document.createElement('li');
  li.className = state;
  li.innerHTML = `<span class="dot"></span><div><div class="title">${esc(text)}</div><div class="detail"></div></div>`;
  $('#progress').appendChild(li);
  return li;
}
const detail = (li, t) => { $('.detail', li).textContent = t; };
const finish = (li, t) => { li.className = 'ok'; detail(li, t); };
const fail = (li, t) => { li.className = 'err'; detail(li, t); };
$('#toReview').onclick = () => { renderReview(); showStep(3); };

// ---------------- step 3: review (checkpoint 1) ----------------
const CHECK = { exact: 'quote found in transcript', close: 'wording matches 80%+', missing: 'not in transcript' };
function evidenceItem(o) {
  return `<li data-id="${o.id}"><blockquote title="Show in transcript">“${esc(o.quote)}”</blockquote>
    <div class="em"><span>${o.interview} · line ${o.line ?? '?'}</span><span class="badge ${o.check}">${CHECK[o.check]}</span><span>${o.kind} · ${o.weight}</span><button type="button" class="link rm-ev">remove</button></div></li>`;
}
function renderReview() {
  const obs = obsMap();
  const n = S.extractions.length;
  const box = $('#themes');
  box.innerHTML = '';
  S.themes.forEach((t) => {
    const r = reach(t, obs);
    const el = document.createElement('article');
    el.className = `theme ${t.status === 'kept' ? 'kept' : ''} ${t.status === 'dropped' ? 'dropped' : ''}`;
    el.innerHTML = `<div class="th">
        <input class="t-title" value="${esc(t.title)}" aria-label="Theme title">
        <select class="effect ${t.effect}" aria-label="Effect on hypothesis">${EFFECTS.map((x) => `<option ${x === t.effect ? 'selected' : ''}>${x}</option>`).join('')}</select>
        <span class="reach"><span class="bar">${S.extractions.map((e) => `<b class="${r.includes(e.id) ? 'on' : ''}" title="${e.id}"></b>`).join('')}</span>heard in ${r.length} of ${n}</span>
      </div>
      <textarea class="t-insight" rows="2" aria-label="Insight">${esc(t.insight)}</textarea>
      <ul class="evidence">${t.evidence.map((id) => obs.get(id)).filter(Boolean).map(evidenceItem).join('')}</ul>
      <div class="actions"><button type="button" class="keep ${t.status === 'kept' ? 'on' : ''}">Keep</button><button type="button" class="drop ${t.status === 'dropped' ? 'on' : ''}">Drop</button></div>`;
    $('.t-title', el).oninput = (e) => { t.title = e.target.value; };
    $('.t-insight', el).oninput = (e) => { t.insight = e.target.value; };
    $('.effect', el).onchange = (e) => { t.effect = e.target.value; e.target.className = 'effect ' + t.effect; tally(); };
    $('.keep', el).onclick = () => { t.status = t.status === 'kept' ? 'open' : 'kept'; renderReview(); };
    $('.drop', el).onclick = () => { t.status = t.status === 'dropped' ? 'open' : 'dropped'; renderReview(); };
    $$('.evidence li', el).forEach((li) => {
      $('blockquote', li).onclick = () => openTranscript(li.dataset.id);
      $('.rm-ev', li).onclick = () => {
        t.evidence = t.evidence.filter((x) => x !== li.dataset.id);
        if (!t.evidence.length) t.status = 'dropped';
        renderReview();
      };
    });
    box.appendChild(el);
  });

  const missing = [...obs.values()].filter((o) => o.check === 'missing');
  const loose = S.unthemed.map((id) => obs.get(id)).filter(Boolean);
  const lo = $('#leftOut');
  lo.innerHTML = `<summary>Left out by the agent (${missing.length + loose.length})</summary><ul>
    ${missing.map((o) => `<li><span class="badge missing">not in transcript</span> ${o.interview}: “${esc(o.modelQuote)}” <span class="muted">(the model's quote could not be found, so it was not used)</span></li>`).join('')}
    ${loose.map((o) => `<li><span class="badge exact">verified</span> ${o.interview}: ${esc(o.summary)}${o.hypothesis === 'contradicts' ? ' <span class="effect contradicts">contradicts</span>' : ''} <button type="button" class="link" data-show="${o.id}">show</button> <button type="button" class="link" data-promote="${o.id}">make it a theme</button></li>`).join('')}
  </ul>`;
  lo.classList.toggle('hidden', !missing.length && !loose.length);
  $$('[data-show]', lo).forEach((b) => (b.onclick = () => openTranscript(b.dataset.show)));
  $$('[data-promote]', lo).forEach((b) => (b.onclick = () => {
    const o = obs.get(b.dataset.promote);
    S.unthemed = S.unthemed.filter((x) => x !== o.id);
    S.themes.push({
      title: o.summary, insight: '', evidence: [o.id], status: 'open', byFounder: true,
      effect: o.hypothesis === 'contradicts' ? 'contradicts' : o.hypothesis === 'supports' ? 'supports' : 'new',
    });
    renderReview();
  }));

  // Code check against a known model bias: evidence against the hypothesis quietly left out.
  const against = loose.filter((o) => o.hypothesis === 'contradicts' && o.weight !== 'weak');
  const warn = $('#againstWarn');
  warn.classList.toggle('hidden', !against.length);
  if (against.length) lo.open = true;
  if (against.length) {
    warn.innerHTML = `The agent left out ${against.length} verified observation${against.length > 1 ? 's' : ''} that contradict${against.length > 1 ? '' : 's'} your hypothesis. Look before you decide: ${against.map((o) => `<button type="button" class="link" data-show="${o.id}">${o.interview}: ${esc(o.summary)}</button>`).join(', ')}. You can turn ${against.length > 1 ? 'them' : 'it'} into a theme under "Left out by the agent".`;
    $$('[data-show]', warn).forEach((b) => (b.onclick = () => openTranscript(b.dataset.show)));
  }

  $('#gaps').innerHTML = S.gaps.map((g) => `<li>${esc(g)}</li>`).join('') || '<li class="muted">None listed.</li>';
  const note = $('#replayNote');
  note.classList.toggle('hidden', !S.replay);
  if (S.replay) note.textContent = `Recorded run: reading, quote checking and theme finding were done on ${S.created.slice(0, 10)} with ${S.ranWith}. Your review here is live.`;
  tally();
}
function tally() {
  const kept = S.themes.filter((t) => t.status === 'kept');
  const open = S.themes.filter((t) => t.status === 'open').length;
  const by = (e) => kept.filter((t) => t.effect === e).length;
  $('#tally').innerHTML = kept.length
    ? `<span>${kept.length} themes kept</span><span class="effect supports">${by('supports')} support</span><span class="effect contradicts">${by('contradicts')} contradict</span><span class="effect mixed">${by('mixed')} mixed</span><span class="effect new">${by('new')} new problem</span>`
    : '<span class="muted">No themes kept yet.</span>';
  const choice = $('input[name=decision]:checked')?.value || '';
  const need = [];
  if (open) need.push(`${open} theme${open > 1 ? 's' : ''} still need Keep or Drop`);
  if (!kept.length && !open) need.push('keep at least one theme');
  if (!choice) need.push('choose your call');
  $('#generate').disabled = need.length > 0;
  say($('#s3msg'), need.length ? 'Before writing: ' + need.join(', ') + '.' : 'Ready.');
}
$$('input[name=decision]').forEach((r) => (r.onchange = tally));

// transcript drawer
function openTranscript(obsId) {
  const o = obsMap().get(obsId);
  const iv = S.interviews.find((x) => x.id === o?.interview);
  if (!o || !iv) return;
  $('#drawerTitle').textContent = `${iv.id} · ${iv.label}`;
  const body = $('#drawerBody');
  let pos = 0;
  body.innerHTML = iv.text.split('\n').map((line, i) => {
    const a = pos, b = pos + line.length;
    pos = b + 1;
    let html = esc(line);
    if (o.start != null && o.end > a && o.start < b) {
      const s = Math.max(o.start, a) - a, e = Math.min(o.end, b) - a;
      html = esc(line.slice(0, s)) + '<mark>' + esc(line.slice(s, e)) + '</mark>' + esc(line.slice(e));
    }
    return `<div class="ln"><i>${i + 1}</i><span>${html || '&nbsp;'}</span></div>`;
  }).join('');
  $('#drawer').classList.remove('hidden');
  body.querySelector('mark')?.scrollIntoView({ block: 'center' });
}
$('#closeDrawer').onclick = () => $('#drawer').classList.add('hidden');
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#drawer').classList.add('hidden'); });

// ---------------- step 4: outputs ----------------
$('#generate').onclick = generate;
async function generate() {
  if (S.timing.reviewStart) S.timing.reviewMs = performance.now() - S.timing.reviewStart;
  S.decision = { choice: $('input[name=decision]:checked')?.value || '', note: $('#decisionNote').value.trim() };
  const kept = S.themes.filter((t) => t.status === 'kept');
  const cfg = getConfig();
  const btn = $('#generate');
  const msg = $('#s3msg');
  btn.disabled = true;
  try {
    if (isReady(cfg)) {
      say(msg, 'Writing the brief, next questions and follow-up drafts…');
      S.outputs = await writeOutputs(cfg, S, kept, S.gaps, S.decision, S.extractions, obsMap(), {
        onLog: (e) => S.log.push(e),
        onWait: (s, code) => say(msg, `Provider busy (${code}). Waiting ${s} s, then trying again.`),
      });
      $('#outNote').classList.add('hidden');
    } else if (S.replay?.outputs) {
      const rec = clone(S.replay.outputs);
      rec.soWhat = (rec.soWhat || []).map((x) => ({ ...x, theme: kept.findIndex((t) => t.title === x.title) })).filter((x) => x.theme >= 0);
      rec.followups = (rec.followups || []).map((f) => ({ ...f, approved: null }));
      S.outputs = rec;
      const note = $('#outNote');
      note.textContent = 'No model is connected, so these outputs are the ones written in the recorded run and do not reflect your edits. Connect a free model (top right) and press "Write brief and next steps" again to rewrite them from your review.';
      note.classList.remove('hidden');
    } else {
      btn.disabled = false;
      return openSettings('Connect a free model to write the brief.');
    }
    S.reached = 4;
    renderOutputs();
    showStep(4);
  } catch (e) {
    say(msg, 'Writing failed: ' + e.message, true);
  } finally {
    btn.disabled = false;
    tally();
  }
}

let tab = 'brief';
$$('#tabs button').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; renderOutputs(); }));
function renderOutputs() {
  if (!S.outputs) return;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  ['brief', 'script', 'follow', 'time'].forEach((t) => $('#tab-' + t).classList.toggle('hidden', t !== tab));
  const fu = S.outputs.followups;
  $('#followCount').textContent = `${fu.filter((f) => f.approved).length}/${fu.length}`;
  if (tab === 'brief') $('#brief').innerHTML = mdToHtml(buildBrief(S));
  if (tab === 'script') renderQuestions();
  if (tab === 'follow') renderFollowups();
  if (tab === 'time') renderTime();
}

function renderQuestions() {
  const ol = $('#questions');
  ol.innerHTML = '';
  S.outputs.questions.forEach((x, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<input value="${esc(x.q)}" aria-label="Question ${i + 1}"><div><span class="why">${esc(x.why)}</span><span class="flag"></span><button type="button" class="link rm">remove</button></div>`;
    const flag = () => { const f = lintQuestion(x.q); $('.flag', li).textContent = f.length ? `  Check wording: ${f.join(', ')}` : ''; };
    $('input', li).oninput = (e) => { x.q = e.target.value; flag(); };
    $('.rm', li).onclick = () => { S.outputs.questions.splice(i, 1); renderQuestions(); };
    flag();
    ol.appendChild(li);
  });
}
$('#addQuestion').onclick = () => { S.outputs.questions.push({ q: '', why: 'added by you' }); renderQuestions(); $('#questions li:last-child input')?.focus(); };

function renderFollowups() {
  const box = $('#followups');
  box.innerHTML = '';
  S.outputs.followups.forEach((f) => {
    const iv = S.interviews.find((x) => x.id === f.interview);
    const el = document.createElement('div');
    el.className = 'fu' + (f.approved ? ' ok' : '');
    el.innerHTML = `<div class="fh"><span>${f.interview} · ${esc(iv?.label || '')}</span><span>${f.approved ? 'Approved by you at ' + f.approved : 'Draft, not approved'}</span></div>
      <textarea ${f.approved ? 'readonly' : ''} aria-label="Follow-up for ${f.interview}">${esc(f.message)}</textarea>
      <div class="row">${f.approved
        ? '<button type="button" class="copy primary">Copy</button><button type="button" class="ghost undo">Edit again</button>'
        : '<button type="button" class="approve">Approve</button><button type="button" class="copy" disabled title="Approve first">Copy</button>'}</div>`;
    $('textarea', el).oninput = (e) => { f.message = e.target.value; };
    $('.approve', el)?.addEventListener('click', () => { f.approved = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); renderOutputs(); });
    $('.undo', el)?.addEventListener('click', () => { f.approved = null; renderOutputs(); });
    $('.copy', el).onclick = async () => { await navigator.clipboard.writeText(f.message); $('.copy', el).textContent = 'Copied'; };
    box.appendChild(el);
  });
  if (!S.outputs.followups.length) box.innerHTML = '<p class="muted">No drafts were written.</p>';
}

function renderTime() {
  const inTok = S.log.reduce((a, x) => a + (x.inTok || 0), 0);
  const outTok = S.log.reduce((a, x) => a + (x.outTok || 0), 0);
  $('#timeReport').innerHTML = `<div class="stat">
    <div><span>Agent time</span><strong>${fmt(S.timing.agentMs)}</strong></div>
    <div><span>Your review</span><strong>${fmt(S.timing.reviewMs)}</strong></div>
    <div><span>Model calls</span><strong>${S.log.length}</strong></div>
    <div><span>Tokens in / out</span><strong>${inTok.toLocaleString()} / ${outTok.toLocaleString()}</strong></div>
    <div><span>Cost</span><strong>0 (free tier)</strong></div></div>`;
  $('#calls').innerHTML = S.log.map((x) => `<tr><td>${esc(x.step)}</td><td>${esc(x.model)}</td><td>${x.inTok.toLocaleString()}</td><td>${x.outTok.toLocaleString()}</td><td>${(x.ms / 1000).toFixed(1)}</td></tr>`).join('');
  const base = $('#baseline');
  base.value = localStorage.getItem('earshot.baseline') || '';
  const saved = () => {
    const per = +base.value;
    const n = S.extractions.length;
    if (!per) { $('#timeSaved').innerHTML = '<p class="muted">Enter your own estimate to compare. Earshot does not invent a baseline.</p>'; return; }
    const manual = per * n;
    const withE = (S.timing.agentMs + S.timing.reviewMs) / 60000;
    const diff = manual - withE;
    $('#timeSaved').innerHTML = `<p>By hand: about ${manual} min for ${n} interviews. With Earshot: ${withE.toFixed(1)} min (agent plus your review). Difference: ${diff >= 0 ? diff.toFixed(0) + ' min saved' : Math.abs(diff).toFixed(0) + ' min more'} (${manual ? Math.round((diff / manual) * 100) : 0}%).</p>`;
  };
  base.oninput = () => { localStorage.setItem('earshot.baseline', base.value); saved(); };
  saved();
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#dlBrief').onclick = () => download('earshot-brief.md', buildBrief(S), 'text/markdown');
$('#copyBrief').onclick = async () => { await navigator.clipboard.writeText(buildBrief(S)); $('#copyBrief').textContent = 'Copied'; };
$('#dlRun').onclick = () => {
  const run = {
    app: 'earshot', version: 1, created: S.created, ranWith: S.ranWith,
    hypothesis: S.hypothesis, segment: S.segment, interviews: S.interviews, extractions: S.extractions,
    agentThemes: S.agentThemes, gaps: S.gaps, unthemed: S.unthemed,
    review: { themes: S.themes, decision: S.decision, reviewMs: S.timing.reviewMs },
    outputs: S.outputs && { ...S.outputs, followups: S.outputs.followups.map((f) => ({ ...f, approved: null })) },
    log: S.log, agentMs: S.timing.agentMs,
  };
  download('earshot-run.json', JSON.stringify(run, null, 2), 'application/json');
};

// ---------------- recorded run (no key needed) ----------------
$('#loadReplay').onclick = async () => {
  try {
    const r = await fetch('sample-run.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('no bundled run');
    applyReplay(await r.json());
  } catch {
    $('#replayFile').click();
  }
};
$('#replayFile').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try { applyReplay(JSON.parse(await f.text())); } catch { say($('#s1msg'), 'That file is not an Earshot run.', true); }
};
function applyReplay(j) {
  if (j.app !== 'earshot' || !Array.isArray(j.extractions)) throw new Error('not a run');
  S = blank();
  Object.assign(S, {
    hypothesis: j.hypothesis, segment: j.segment, interviews: j.interviews, extractions: j.extractions,
    agentThemes: j.agentThemes, themes: clone(j.agentThemes).map((t) => ({ ...t, status: 'open' })),
    gaps: j.gaps || [], unthemed: j.unthemed || [], log: j.log || [], ranWith: j.ranWith, created: j.created, replay: j, reached: 3,
  });
  S.timing.agentMs = j.agentMs || 0;
  $('#hyp').value = S.hypothesis;
  $('#segment').value = S.segment || '';
  draft = S.interviews.map((x) => ({ label: x.label, text: x.text }));
  renderInterviews();
  $$('input[name=decision]').forEach((r) => (r.checked = false));
  $('#decisionNote').value = '';
  renderReview();
  showStep(3);
}

// ---------------- settings ----------------
const dlg = $('#settings');
function badge() {
  const c = getConfig();
  $('#modelBadge').textContent = isReady(c) ? `${PROVIDERS[c.provider].label.split(' (')[0]} · ${c.model}` : 'not set';
}
function fillProvider(p, cfg) {
  const info = PROVIDERS[p];
  $('#providerNote').textContent = info.note || '';
  $('#keyRow').classList.toggle('hidden', !info.needsKey);
  $('#rememberRow').classList.toggle('hidden', !info.needsKey);
  $('#baseRow').classList.toggle('hidden', p !== 'ollama');
  if (info.keyUrl) $('#keyLink').href = info.keyUrl;
  $('#apiKey').value = cfg && cfg.provider === p ? cfg.key : '';
  $('#remember').checked = !!(cfg && cfg.provider === p && cfg.remember);
  $('#baseUrl').value = cfg && cfg.provider === p && cfg.base ? cfg.base : info.base || '';
  const m = cfg && cfg.provider === p ? cfg.model : '';
  $('#model').innerHTML = m ? `<option>${esc(m)}</option>` : '<option value="">(load the list first)</option>';
}
function openSettings(message = '') {
  const cfg = getConfig();
  $('#provider').innerHTML = Object.entries(PROVIDERS).map(([k, v]) => `<option value="${k}" ${k === cfg.provider ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  fillProvider(cfg.provider, cfg);
  say($('#settingsMsg'), message);
  dlg.showModal();
}
function formCfg() {
  return { provider: $('#provider').value, model: $('#model').value, base: $('#baseUrl').value.trim() || PROVIDERS[$('#provider').value].base, key: $('#apiKey').value.trim(), remember: $('#remember').checked };
}
$('#btnSettings').onclick = () => openSettings();
$('#provider').onchange = () => { const p = $('#provider').value; const cfg = getConfig(); fillProvider(p, cfg.provider === p ? cfg : null); say($('#settingsMsg'), ''); };
async function loadModelList() {
  const c = formCfg();
  if (PROVIDERS[c.provider].needsKey && !c.key) { say($('#settingsMsg'), 'Paste your free key first.', true); return false; }
  say($('#settingsMsg'), 'Loading models…');
  try {
    const list = await listModels(c);
    if (!list.length) { say($('#settingsMsg'), 'No free models found for this key.', true); return false; }
    $('#model').innerHTML = list.map((m) => `<option ${m === c.model ? 'selected' : ''}>${esc(m)}</option>`).join('');
    say($('#settingsMsg'), `Key works. ${list.length} models; the first one is a good default.`);
    return true;
  } catch (e) {
    say($('#settingsMsg'), 'Could not reach the provider: ' + e.message, true);
    return false;
  }
}
$('#loadModels').onclick = loadModelList;
let keyTimer = 0;
$('#apiKey').addEventListener('input', () => {
  clearTimeout(keyTimer);
  if ($('#apiKey').value.trim().length >= 20) keyTimer = setTimeout(loadModelList, 400);
});
$('#saveSettings').addEventListener('click', async (e) => {
  e.preventDefault();
  const c = formCfg();
  if (PROVIDERS[c.provider].needsKey && !c.key) return say($('#settingsMsg'), 'The key box is empty. Paste your free key, then Save.', true);
  if (!c.model && !(await loadModelList())) return;
  saveConfig(formCfg());
  dlg.close('save');
});
$('#forget').onclick = () => { forgetKeys(); $('#apiKey').value = ''; say($('#settingsMsg'), 'Saved keys removed from this browser.'); badge(); };
dlg.addEventListener('close', () => { badge(); });

// ---------------- tiny markdown ----------------
function mdToHtml(md) {
  const out = [];
  let list = null, para = [], quote = [];
  const flushP = () => { if (para.length) { out.push(`<p>${para.join('<br>')}</p>`); para = []; } };
  const flushQ = () => { if (quote.length) { out.push(`<blockquote>${quote.join('<br>')}</blockquote>`); quote = []; } };
  const closeL = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!line.trim()) { flushP(); flushQ(); closeL(); continue; }
    if ((m = line.match(/^(#{1,3}) (.*)/))) { flushP(); flushQ(); closeL(); out.push(`<h${m[1].length}>${esc(m[2])}</h${m[1].length}>`); continue; }
    if ((m = line.match(/^> ?(.*)/))) { flushP(); closeL(); quote.push(esc(m[1])); continue; }
    if ((m = line.match(/^- (.*)/))) { flushP(); flushQ(); if (list !== 'ul') { closeL(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${esc(m[1])}</li>`); continue; }
    if ((m = line.match(/^\d+\. (.*)/))) { flushP(); flushQ(); if (list !== 'ol') { closeL(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${esc(m[1])}`); continue; }
    if (list === 'ol' && /^\s{2,}/.test(raw)) { out.push(`<br><span class="muted">${esc(line.trim())}</span>`); continue; }
    flushQ();
    para.push(esc(line));
  }
  flushP(); flushQ(); closeL();
  return out.join('\n');
}

// ---------------- start ----------------
renderInterviews();
badge();
updateNav();
