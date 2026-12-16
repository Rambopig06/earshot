# Earshot

Customer interviews in, checked evidence out. You make the call.

Earshot is an AI agent for the customer discovery step of an early-stage startup. A founder pastes the transcripts or notes of their interviews. Earshot pulls out what people actually said, checks every quote against the transcript in code, groups the evidence into themes for and against the founder's hypothesis, and then stops. The founder keeps, edits or drops each theme and makes the decision. Only then does Earshot write the brief, the next interview script and follow-up drafts, and every follow-up stays locked until the founder approves it.

- Live app: https://rambopig06.github.io/earshot/
- Code: https://github.com/Rambopig06/earshot
- Demo video (2 min 45 s): https://youtu.be/pGRpkrHit0Q
- No key needed to try it: open the app and press **Open a recorded run**. The agent part was recorded with a free model; the review and decision steps are live.

![Earshot review step: every quote is checked against the transcript before the founder keeps or drops a theme](screenshot.png)

## The problem

After a week of interviews a founder has five to ten transcripts and a feeling. Turning them into something you can act on means rereading everything, copying quotes into a doc, counting who said what, and being honest about the interviews that did not fit. It is slow, and it is easy to remember the quotes you liked and forget the ones that hurt.

The usual shortcut, pasting everything into a chatbot and asking for a summary, has two problems. The summary can contain quotes nobody said, and it quietly makes the decision for you.

## What Earshot does

```mermaid
flowchart LR
  A[Transcripts and hypothesis] --> B[Mask emails, phones, links, names<br/>code]
  B --> C[Extract observations<br/>1 model call per interview]
  C --> D[Check every quote against the transcript<br/>code]
  D --> E[Group into themes, list gaps<br/>1 model call]
  E --> F{{Checkpoint 1<br/>Founder keeps, edits, drops themes<br/>and makes the decision}}
  F --> G[Write headline, next questions, follow-ups<br/>1 model call]
  G --> H[Assemble brief with verbatim quotes<br/>code]
  G --> I{{Checkpoint 2<br/>Founder approves each follow-up<br/>before it can be copied}}
  G --> J[Flag leading or hypothetical questions<br/>code]
```

1. **Interviews.** Hypothesis, who you talked to, one box per interview. Names, emails, phone numbers and links are masked before anything leaves the browser.
2. **Agent run.** One call per interview returns observations (pain, workaround, cost, tool, budget, objection, context), each with a quote the model says is verbatim. Code then looks for that quote in the transcript: `exact`, `close` (80%+ of the words in one passage, and the transcript's own words are shown), or `not found` (the observation is dropped and listed so you can see it). One more call groups the verified observations into themes and lists what the interviews did not answer. How many interviews back each theme is counted in code, not by the model.
3. **Your review (checkpoint 1).** If the agent left out verified evidence against the hypothesis, a warning says so first and the founder can turn it into a theme. Every theme shows its evidence with interview and line number; click a quote to see it highlighted in the transcript. Edit titles and sentences, change whether a theme supports or contradicts the hypothesis, remove weak evidence, keep or drop. The write step is disabled until every theme is decided and the founder picks a call: keep going, change the hypothesis, or interview more.
4. **Outputs.** A markdown brief (quotes are inserted by code from the transcript, never rewritten by the model), a next interview script with leading or hypothetical wording flagged by code, follow-up drafts that must be approved one by one (Earshot never sends anything), and a time and cost report for the run.

## Human judgment

| The agent does | The founder decides |
|---|---|
| Reads every interview and proposes observations with quotes | Which themes are real and worth acting on (keep, edit, drop) |
| Checks quotes against the transcript (code) | Whether to trust evidence the checker marked `close` |
| Counts how many interviews back each theme (code) | Whether a theme supports or contradicts the hypothesis |
| Lists gaps the interviews did not answer | The decision: keep going, change the hypothesis, or interview more, and why |
| Drafts next questions and flags leading wording (code) | Which questions to ask next |
| Drafts follow-up messages | Whether each message goes out (approve, then copy; nothing is sent automatically) |

The decision is never pre-filled. The brief records it in the founder's own words.

## Free models only

Earshot has no backend. The page calls the model provider straight from the browser with the user's own free key, which is kept in the browser (session only unless "remember" is ticked) and sent only to that provider.

| Option | Cost | Notes |
|---|---|---|
| Google Gemini API, free tier (AI Studio key, no billing account) | 0 | Default. Model list loaded from the API; "flash" models are enough. |
| Groq, free tier | 0 | Small per-minute token limits; Earshot waits and retries on 429. |
| OpenRouter, models ending in `:free` only | 0 | The model list is filtered to free ids. |
| Ollama on your own computer (open-weight models) | 0 | Nothing leaves your machine. Start Ollama with `OLLAMA_ORIGINS` set to the page's address. |

No paid API, credits or subscription is used anywhere.

## Try it

- **Without a key:** open the live app, press **Open a recorded run**, review the themes, make your call, press **Write brief and next steps**. With no model connected you get the outputs recorded in the original run.
- **With a free key:** click **Model** (top right), pick a provider, paste a free key, **Load models**, pick one, **Save**. Then **Try with 4 sample interviews** and **Run the agent**, or paste your own interviews.
- **Locally:** `python3 -m http.server 8000` in this folder, then open http://localhost:8000. No build step, no dependencies.

The four sample interviews are fictional and written for the demo (a café owner, a bakery branch manager, a bubble tea shop owner and a brunch restaurant owner). They are deliberately mixed: some support the hypothesis, one contradicts it, and two point to different problems (6 a.m. sick calls, payroll after swaps).

## AI usage disclosure

| What | Model and provider | Plan | Calls per run | Tokens per run |
|---|---|---|---|---|
| Extract observations | `gemini-3.5-flash` via Google Gemini API | Free tier (no billing account) | 1 per interview | about 860 in / 2,500 out per interview |
| Group into themes | same | Free tier | 1 | 1,792 in / 3,260 out |
| Write next steps | same | Free tier | 1 | 1,400 in / 2,309 out |

Recorded run on the 4 sample interviews (2026-12-12): 6 calls, 6,633 tokens in and 15,534 tokens out (output includes the model's thinking tokens), 1 min 16 s of agent time. Cost 0. These numbers are in `sample-run.json` and in the app's Time and cost tab. Any free model the provider lists can be chosen instead.

Code: written by the team with help from an AI coding assistant (Claude by Anthropic). The prompts, the checks in code and the product decisions are ours, and every file was reviewed and tested by us.

## Time saved

| | By hand | With Earshot |
|---|---|---|
| 4 sample interviews | 34 min 17 s | 2 min 35 s (1 min 16 s agent time + 1 min 19 s review) |
| Saved | | 31 min 42 s (92%) |

Method: on December 16, 2026 one team member did the whole task by hand on the four sample interviews (reread, pull quotes with line numbers, group and count, write a one-page summary with the next questions) and timed it with a stopwatch. The same person timed the review step in the app on the recorded run; the agent time is from that recorded run (Time and cost tab). It is one person and one set of interviews, and they had already seen the app's themes before working by hand, so treat it as a first measurement, not a benchmark.

The app's Time and cost tab shows agent time and review time for every run, and compares them with the user's own baseline estimate; it does not invent a baseline.

## Responsible AI

**Data and privacy**
- Emails, phone numbers, links and any names the user lists are masked in code before text is sent to a model. The masked text is what the agent, the brief and the transcript viewer use.
- There is no Earshot server and no database. Interviews and keys stay in the browser; reloading the page clears the interviews.
- Free tiers can have weaker privacy terms (Google may use Gemini API free-tier prompts to improve its products). The app says so next to the provider. For sensitive interviews use Ollama, which keeps everything on your computer.

**What the checks catch and what they do not**
- Invented or stitched-together quotes are caught by the quote check and left out. A quote can still be real but read in the wrong way (sarcasm, a hypothetical, the interviewer's framing). That is why every quote links to its place in the transcript and why the founder reviews before anything is written.
- Counts of how many interviews back a theme are computed in code. The model's own sense of "most people said" is not used.
- Five interviews are not a market. The brief says how many interviews each theme rests on, and the founder can choose "not enough evidence yet".

**Bias and limits**
- Models tend to prefer vivid quotes and tidy stories. The extraction prompt asks for evidence against the hypothesis as carefully as evidence for it, and themes that contradict it are kept and labelled.
- Prompts and the question checker are written for English. Other languages run but the leading-question check will miss things.
- Long transcripts can exceed free-tier limits on some providers; Earshot waits and retries, then stops with a clear message rather than skipping an interview.

**Failure cases seen in testing**
- Google retired `gemini-2.5-flash` for new keys (404 "no longer available to new users"). Earshot now lists `gemini-flash-latest` and the newest stable flash models first, and shows the provider's error in plain words if a model is gone.
- In the recorded run the model wrote "the last digital tool you asked your staff to adoption". Wording mistakes like this are why the next interview script is editable and goes through the founder.
- 4 of 25 verified observations fit no theme. One of them was the clearest evidence against the hypothesis: the bubble tea owner saying swaps are "not a problem for us". The model had tagged it `contradicts` itself and still left it out of every theme. Earshot now checks this in code: when verified evidence against the hypothesis is left out, a warning appears at the top of the review, and the founder can turn any left-out observation into its own theme with one click.
- In developer tests with a stand-in model, an invented quote and a reworded quote were caught by the quote check (`not found` and `close`). In the recorded Gemini run all 25 quotes matched the transcript exactly.

## Files

| File | What it does |
|---|---|
| `index.html`, `styles.css` | The four steps |
| `app.js` | Screens, checkpoints, transcript viewer, brief download, time report |
| `agent.js` | Masking, the three prompts, theme clean-up, question checker, brief assembly |
| `verify.js` | Quote check against the transcript (no model) |
| `llm.js` | Free providers, model list, retries |
| `samples.js` | Four fictional sample interviews |
| `sample-run.json` | A recorded run for trying the app without a key |
| `mock.js` | Developer test stand-in, only with `?mock=1` |

## License

MIT
