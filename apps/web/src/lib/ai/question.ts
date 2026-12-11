/**
 * Whether search's text is a question for Ask (cNWkU9Bm). Apart from ask.ts: search loads with the
 * app's start, Ask's request code only when Ask opens.
 */
const QUESTION_WORDS = new Set(
  [
    // English (request words such as "list" or "plan" are search words too: not these)
    'what',
    'whats',
    "what's",
    'which',
    'when',
    'where',
    'who',
    'why',
    'how',
    'does',
    'did',
    'is',
    'are',
    'am',
    'was',
    'were',
    'can',
    'could',
    'should',
    'would',
    'will',
    'summarize',
    'summarise',
    // German
    'welche',
    'welcher',
    'welches',
    'wann',
    'wo',
    'wer',
    'warum',
    'wieso',
    'weshalb',
    'wie',
    'ist',
    'sind',
    'kann',
    'kannst',
    'soll',
    'sollte',
    'muss',
    'gibt',
    'fasse',
  ].map((w) => w.toLowerCase()),
);

/**
 * Whether search's text reads like a question for Ask (its row on top of the results): a "?" at
 * the end, or three words or more starting with a question word. Decided from the text alone, as
 * it's typed: the row Enter opens never changes after the fact.
 */
export function readsLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 4) return false;
  if (/[?？]$/.test(t)) return true;
  const words = t.toLowerCase().split(/\s+/);
  return words.length >= 3 && QUESTION_WORDS.has(words[0]!.replace(/[,.:!]$/, ''));
}
