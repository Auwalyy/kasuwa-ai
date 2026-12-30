import type { Metadata } from 'next';
import { CallToAction, PageIntro } from '@/components/marketing/parts';

export const metadata: Metadata = {
  title: 'Solutions',
  description: 'How fashion sellers, beauty shops and growing teams can work with KASUWA AI.',
};

const CASES = [
  {
    name: 'Fashion sellers',
    tag: 'We start here',
    problem:
      'The same dress in five sizes, three people asking for the last one, and a deposit for the one that still has to be sewn.',
    ways: [
      'Each size and colour is a variant with its own stock, so the last one is sold once.',
      'Take a deposit now and the balance on delivery. The order shows what is still open.',
      'A return can put the piece back into stock, and stays in the history.',
    ],
  },
  {
    name: 'Beauty and cosmetics',
    tag: null,
    problem:
      'Customers ask the same questions about shades, ingredients and delivery, all day long.',
    ways: [
      'Write your answers down once. The agent finds the right one and shows your team its source.',
      'A question that your documents do not answer is handed to a person.',
      'You are told when a product runs low, before you have to say sorry.',
    ],
  },
  {
    name: 'Teams that share one number',
    tag: null,
    problem: 'Four people, one phone, and nobody knows who promised the discount.',
    ways: [
      'Everyone signs in with their own account and sees the same conversations.',
      'Roles decide who can record money, change prices or only look.',
      'Every change has a name and a time.',
    ],
  },
];

export default function SolutionsPage() {
  return (
    <>
      <PageIntro title="Made for shops that sell in the chat">
        <p>
          We are building KASUWA AI for fashion sellers in Lagos first. Other shops that sell
          through messages have much of the same work, and can use it too.
        </p>
      </PageIntro>
      <div className="mx-auto max-w-6xl space-y-6 px-6 pt-14">
        {CASES.map(({ name, tag, problem, ways }) => (
          <section key={name} className="border-line bg-surface rounded-2xl border p-6 sm:p-10">
            <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
              <div>
                <h2 className="text-2xl font-bold tracking-tight">{name}</h2>
                {tag && <p className="text-brand mt-1 font-semibold">{tag}</p>}
                <p className="mt-4 text-lg">{problem}</p>
              </div>
              <ul className="text-muted space-y-4">
                {ways.map((way) => (
                  <li key={way} className="border-accent border-l-3 pl-4">
                    {way}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ))}
      </div>
      <CallToAction />
    </>
  );
}
