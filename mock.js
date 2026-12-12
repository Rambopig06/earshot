// Developer-only stand-in for a model (?mock=1). It never runs in a normal session.
// It deliberately returns one slightly reworded quote and one invented quote
// so the quote checker can be tested.

const KINDS = ['context', 'pain', 'workaround', 'cost', 'tool', 'budget'];

export function mockChat(step, user) {
  if (step.startsWith('extract')) return mockExtract(step, user);
  if (step === 'synthesize') return mockSynth(user);
  return mockWrite(user);
}

function mockExtract(step, user) {
  const m = user.match(/TRANSCRIPT START\n([\s\S]*)\nTRANSCRIPT END/);
  const text = m ? m[1] : '';
  const said = text.split('\n')
    .filter((l) => /^[^:]{1,30}:/.test(l) && !/^interviewer:/i.test(l))
    .map((l) => l.replace(/^[^:]{1,30}:\s*/, ''))
    .flatMap((l) => l.split(/(?<=[.!?])\s+/))
    .filter((s) => s.split(/\s+/).length >= 7);
  const pick = said.filter((_, i) => i % 2 === 0).slice(0, 6);
  const observations = pick.map((q, i) => ({
    kind: KINDS[i % KINDS.length],
    summary: q.split(/\s+/).slice(0, 10).join(' '),
    quote: q,
    hypothesis: i % 3 === 1 ? 'supports' : i % 3 === 2 ? 'contradicts' : 'unrelated',
    weight: ['strong', 'medium', 'weak'][i % 3],
  }));
  if (step.endsWith('I1') && observations.length) {
    const o = observations[observations.length - 1];
    o.quote = o.quote.replace(/\b(\w{4,})\b/, 'really');
  }
  if (step.endsWith('I2')) {
    observations.push({ kind: 'pain', summary: 'Invented by the mock', quote: 'We lose about ten thousand euros a year because of scheduling chaos', hypothesis: 'supports', weight: 'strong' });
  }
  return { who: 'Mock interviewee summary.', observations };
}

function mockSynth(user) {
  const ids = [...user.matchAll(/^\s+(I\d+-\d+) \| (\w+)/gm)].map((m) => ({ id: m[1], kind: m[2] }));
  const groups = {};
  for (const x of ids) (groups[x.kind] ||= []).push(x.id);
  const effects = ['supports', 'contradicts', 'new', 'mixed'];
  const themes = Object.entries(groups).slice(0, 6).map(([kind, list], i) => ({
    title: `Mock theme about ${kind}`,
    insight: `Mock insight grouping every ${kind} observation.`,
    effect: effects[i % effects.length],
    observation_ids: list,
  }));
  themes.push({ title: 'Theme with an invented id', insight: 'Should be removed by code.', effect: 'mixed', observation_ids: ['I9-99'] });
  return { themes, gaps: ['Mock gap: how often does this happen?', 'Mock gap: who pays?'] };
}

function mockWrite(user) {
  const n = (user.match(/^\[\d+\]/gm) || []).length;
  const ivs = [...user.matchAll(/^(I\d+):/gm)].map((m) => m[1]);
  return {
    headline: 'Mock headline for testing the screens.',
    so_what: Array.from({ length: n }, (_, i) => ({ theme: i, text: `Mock so-what for theme ${i + 1}.` })),
    next_questions: [
      { q: 'Tell me about the last time a shift changed after the schedule was posted.', why: 'Mock: frequency' },
      { q: 'Would you use an app that fixed this?', why: 'Mock: should be flagged as hypothetical' },
      { q: 'What did you do the last time nobody showed up?', why: 'Mock: workaround' },
    ],
    followups: ivs.map((id) => ({ interview: id, message: `Hi [name], thanks again. Mock follow-up for ${id}.` })),
  };
}
