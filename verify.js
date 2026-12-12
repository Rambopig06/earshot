// Quote checking. Runs in plain code, no model involved.
// Every quote the model returns is looked up in the transcript the model actually saw.

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

function tokens(text) {
  const out = [];
  for (const m of text.matchAll(WORD)) {
    out.push({ w: m[0].toLowerCase().replace(/’/g, "'"), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

// status: "exact"  = same words in the same order (punctuation and case ignored)
//         "close"  = at least 80% of the words match one passage (the model tidied the wording)
//         "missing" = no passage matches; the observation is not used
export function verifyQuote(quote, transcript) {
  const q = tokens(quote || '');
  const t = tokens(transcript || '');
  const n = q.length;
  if (n < 3 || t.length < n) return { status: 'missing', score: 0 };

  // exact sequence
  for (let i = 0; i + n <= t.length; i++) {
    let ok = true;
    for (let j = 0; j < n; j++) if (t[i + j].w !== q[j].w) { ok = false; break; }
    if (ok) return span(transcript, t, i, i + n - 1, 'exact', 1);
  }

  // best window by word overlap
  const want = new Map();
  for (const x of q) want.set(x.w, (want.get(x.w) || 0) + 1);
  let best = 0, bestI = -1;
  for (let i = 0; i + n <= t.length; i++) {
    const have = new Map(want);
    let hit = 0;
    for (let j = 0; j < n; j++) {
      const c = have.get(t[i + j].w);
      if (c) { hit++; have.set(t[i + j].w, c - 1); }
    }
    const score = hit / n;
    if (score > best) { best = score; bestI = i; }
  }
  if (best >= 0.8) return span(transcript, t, bestI, bestI + n - 1, 'close', best);
  return { status: 'missing', score: best };
}

function span(text, t, a, b, status, score) {
  const start = t[a].start, end = t[b].end;
  return { status, score, start, end, line: lineOf(text, start), text: text.slice(start, end) };
}
