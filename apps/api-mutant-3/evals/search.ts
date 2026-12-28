/**
 * Measures with the real embedding model whether questions find the right document. The shop is
 * invented. Usage: npm run eval:search -w @kasuwa/api
 */
import { createEmbedder } from '../src/ai/embedder.js';
import { loadEnv } from '../src/config/env.js';
import { MIN_SCORE } from '../src/modules/knowledge/search.js';

const DOCUMENTS: Record<string, string> = {
  returns: 'You can return unworn items within 7 days of delivery. Sale items cannot be returned.',
  refunds: 'Approved refunds are paid to the same bank account within 5 working days.',
  delivery:
    'Delivery within Kano costs NGN 1,500 and takes 1 to 2 days. Other states cost NGN 4,000 and take 3 to 5 days.',
  hours: 'The shop is open Monday to Saturday from 9 am to 6 pm. We are closed on Sundays.',
  location: 'Our shop is at 12 Zoo Road, Kano, next to the central mosque. Parking is free.',
  payment: 'We accept bank transfer, card and cash on delivery. Cash on delivery is only for Kano.',
  sizes:
    'Our sizes run from S (UK 8) to XXL (UK 20). If you are between two sizes, take the larger.',
  care: 'Wash Ankara in cold water by hand and dry it in the shade. Do not use bleach.',
  tailoring:
    'We sew custom outfits from your measurements. It takes 10 days and needs a 50% deposit.',
  wholesale:
    'Resellers who buy 20 pieces or more get wholesale prices. Ask our manager for the list.',
};
const QUESTIONS: [language: string, question: string, answer: string | null][] = [
  ['en', 'Can I bring back a dress that does not suit me?', 'returns'],
  ['en', 'When will I get my money back?', 'refunds'],
  ['en', 'How much is shipping to Lagos?', 'delivery'],
  ['en', 'Are you open this Sunday?', 'hours'],
  ['en', 'I wear UK 14, will it fit?', 'sizes'],
  ['en', 'Can you make something to my measurements?', 'tailoring'],
  ['pcm', 'Abeg where una shop dey?', 'location'],
  ['pcm', 'I fit pay when una bring am come?', 'payment'],
  ['pcm', 'How I go take wash dis Ankara make e no spoil?', 'care'],
  ['pcm', 'How many days e go take reach Abuja?', 'delivery'],
  ['pcm', 'I wan buy plenty go sell, una get better price?', 'wholesale'],
  ['pcm', 'If the cloth no size me, I fit return am?', 'returns'],
  ['ha', 'Nawa ne kuɗin kai kaya zuwa Kaduna?', 'delivery'],
  ['ha', 'Ina shagonku yake?', 'location'],
  ['ha', 'Kuna buɗewa ranar Lahadi?', 'hours'],
  ['ha', 'Zan iya mayar da rigar da na saya?', 'returns'],
  ['ha', 'Yaya zan wanke Ankara?', 'care'],
  ['ha', 'Zan iya biya da kuɗi a hannu idan an kawo?', 'payment'],
  ['en', 'Do you repair phones?', null],
  ['en', 'What is the capital of France?', null],
  ['pcm', 'Una dey sell generator?', null],
  ['ha', 'Wa ya ci wasan ƙwallon ƙafa jiya?', null],
];

const embedder = createEmbedder(loadEnv());
if (!embedder) throw new Error('Set GEMINI_API_KEY in .env');
const signal = AbortSignal.timeout(60_000);
const names = Object.keys(DOCUMENTS);
const documents = (
  await Promise.all(names.map((n) => embedder.documents(n, [DOCUMENTS[n] ?? ''], signal)))
).map((d) => d.vectors[0] ?? []);
const asked = await Promise.all(QUESTIONS.map(([, question]) => embedder.query(question, signal)));

let first = 0;
let kept = 0;
let noise = 0;
QUESTIONS.forEach(([language, question, answer], i) => {
  const vector = asked[i]?.vectors[0] ?? [];
  const ranked = documents
    .map((d, n) => ({
      name: names[n],
      score: d.reduce((sum, x, k) => sum + x * (vector[k] ?? 0), 0),
    }))
    .sort((a, b) => b.score - a.score);
  const rank = answer ? ranked.findIndex((r) => r.name === answer) : 0;
  const score = ranked[rank]?.score ?? 0;
  if (answer && rank === 0) first++;
  if (answer && rank < 4 && score >= MIN_SCORE) kept++;
  if (!answer && score >= MIN_SCORE) noise++;
  const place = answer
    ? `${answer} is number ${rank + 1}`
    : `no answer, best is ${ranked[0]?.name}`;
  console.log(`${language.padEnd(4)}${score.toFixed(3)}  ${place}  "${question}"`);
});
const answerable = QUESTIONS.filter(([, , answer]) => answer).length;
console.log(
  `\nRight document first: ${first}/${answerable}. Passed to the agent: ${kept}/${answerable}. ` +
    `Unrelated questions that still find something: ${noise}/${QUESTIONS.length - answerable}.`,
);
