import type { Metadata } from 'next';
import { Plans } from '@/components/marketing/plans';
import { PageIntro, Section } from '@/components/marketing/parts';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Monthly plans in naira, paid in advance and without automatic charges.',
};

const QUESTIONS = [
  [
    'Is anything charged by itself?',
    'No. You pay in advance for 1, 3 or 12 months. We remind you before the time ends, and you decide.',
  ],
  [
    'What happens when I stop paying?',
    'After some days of grace, AI agents and automations stop. Your data stays, and your team can keep working by hand.',
  ],
  [
    'What counts as an AI answer?',
    'Each time an agent works on a message, for a customer or for your team. Tests count too, because they cost us the same.',
  ],
  [
    'Can I change my plan?',
    'A larger plan starts at once, and we take off what is left of the old one. A smaller plan starts after the time that you paid for.',
  ],
  [
    'Do you take a part of my sales?',
    'No. Customers pay into your own Paystack or Flutterwave account. The fee of the provider is between you and them.',
  ],
];

export default function PricingPage() {
  return (
    <>
      <PageIntro title="Pricing in naira, without surprises">
        <p>One price per business and month. You choose the plan by how much the agents do.</p>
      </PageIntro>
      <div className="mx-auto max-w-6xl px-6 pt-10">
        <Plans />
      </div>
      <Section title="Questions about paying">
        <dl className="border-line border-t">
          {QUESTIONS.map(([question, answer]) => (
            <div
              key={question}
              className="border-line grid gap-x-10 gap-y-2 border-b py-5 md:grid-cols-[2fr_3fr]"
            >
              <dt className="font-semibold">{question}</dt>
              <dd className="text-muted">{answer}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}
