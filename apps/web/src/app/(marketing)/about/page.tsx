import type { Metadata } from 'next';
import { CallToAction, PageIntro } from '@/components/marketing/parts';

export const metadata: Metadata = {
  title: 'About',
  description: 'Why KASUWA AI exists, and what we promise the people who use it.',
};

const PROMISES = [
  [
    'Your money goes to you',
    'Customers pay into your own account. We do not hold it, and we do not take a share of a sale.',
  ],
  [
    'We say what works',
    'If something is in testing or only planned, this website says so. We do not show invented customers or figures.',
  ],
  [
    'Your chats stay yours',
    'Each business is kept apart from every other. Our support can see technical details only when you allow it, never what customers write, and you see each time that we looked.',
  ],
  [
    'A person stays in charge',
    'An agent can help, but you decide what it may do alone. Money is never returned without a person.',
  ],
];

export default function AboutPage() {
  return (
    <>
      <PageIntro title="A market runs on conversation">
        <p>
          Kasuwa is the Hausa word for market. In a market, you ask, you agree, you pay, and you
          take your goods home. In a chat, those four steps are easily lost between messages,
          screenshots and riders.
        </p>
        <p>
          KASUWA AI brings them back together, so that a small team can serve many customers and
          still know where each order stands.
        </p>
      </PageIntro>
      <section className="mx-auto max-w-6xl px-6 pt-20">
        <h2 className="text-3xl font-bold tracking-tight">What we promise</h2>
        <ul className="mt-8 grid gap-x-12 gap-y-10 sm:grid-cols-2">
          {PROMISES.map(([name, text]) => (
            <li key={name}>
              <h3 className="text-xl font-semibold">{name}</h3>
              <p className="text-muted mt-2">{text}</p>
            </li>
          ))}
        </ul>
      </section>
      <CallToAction />
    </>
  );
}
