import Link from 'next/link';
import { ApprovalDemo } from '@/components/marketing/approval-demo';
import { OrderDemo } from '@/components/marketing/order-demo';
import { CallToAction, ON_GREEN, Section } from '@/components/marketing/parts';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const MOMENTS = [
  [
    '“How much?” at eleven at night',
    'An AI agent answers with your price and your stock, and stays within the opening hours that you set for it.',
  ],
  [
    '“I have paid”, with a screenshot',
    'The order stays unpaid until Paystack or Flutterwave confirms the money, or someone on your team records it.',
  ],
  [
    '“Where is my order?”',
    'Everyone on the team sees whether it is packed, on its way or delivered, and who did what.',
  ],
  [
    'Two people answer the same customer',
    'Each conversation has one owner. Private notes stay inside the team.',
  ],
];

const RULES = [
  [
    'It uses your facts',
    'Prices, stock and policies come from what you enter, not from the internet.',
  ],
  [
    'It asks before it acts',
    'Orders and payment links wait for your approval until you allow more.',
  ],
  [
    'It never says “paid” by itself',
    'Only the payment provider or your team can make an order paid.',
  ],
  ['It knows when to stop', 'Complaints and requests for a person go to your team, with a reason.'],
];

const CONNECTIONS = [
  ['WhatsApp', 'Through the official WhatsApp Business Platform of Meta', 'In testing'],
  ['Paystack', 'Payment links into your own Paystack account', 'In testing'],
  ['Flutterwave', 'Payment links into your own Flutterwave account', 'In testing'],
  ['Instagram', 'Direct messages in the same inbox', 'Planned'],
];

export default function HomePage() {
  return (
    <>
      <div className="bg-brand-strong text-white">
        <div className="mx-auto max-w-6xl px-6 pt-14 pb-56 sm:pt-20 md:pb-64">
          <h1 className="max-w-4xl text-4xl font-bold tracking-tight sm:text-6xl">
            From customer conversation to completed order
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-white/85">
            KASUWA AI helps social-commerce businesses turn customer conversations into organised,
            verified and fulfilled orders. We are building it for fashion sellers in Lagos first.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/register" className={ON_GREEN}>
              Create your workspace
            </Link>
            <Link
              href="/product"
              className={cn(
                buttonVariants({ variant: 'ghost' }),
                'border border-white/40 hover:bg-white/10',
              )}
            >
              See the product
            </Link>
          </div>
        </div>
      </div>
      <div className="mx-auto -mt-44 max-w-5xl px-4 sm:px-6 md:-mt-52">
        <h2 className="sr-only">One order, from both sides</h2>
        <OrderDemo />
      </div>

      <Section title="You know these moments">
        <dl className="border-line border-t">
          {MOMENTS.map(([moment, answer]) => (
            <div
              key={moment}
              className="border-line grid gap-x-10 gap-y-2 border-b py-6 md:grid-cols-[2fr_3fr]"
            >
              <dt className="text-xl font-semibold">{moment}</dt>
              <dd className="text-muted text-lg">{answer}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section
        title="An agent that works by your rules"
        intro="It answers in the languages that you choose, and you can test it on yourself before a customer meets it."
      >
        <div className="grid items-start gap-10 lg:grid-cols-[3fr_2fr]">
          <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {RULES.map(([name, text]) => (
              <li key={name}>
                <h3 className="text-lg font-semibold">{name}</h3>
                <p className="text-muted mt-1">{text}</p>
              </li>
            ))}
          </ul>
          <ApprovalDemo />
        </div>
      </Section>

      <Section
        title="Works with what you already use"
        intro="We say honestly how far each connection is. In testing means that it is built, but not yet proven with real accounts."
      >
        <ul className="border-line divide-line bg-surface divide-y rounded-2xl border">
          {CONNECTIONS.map(([name, text, status]) => (
            <li
              key={name}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-6 py-4"
            >
              <p>
                <span className="font-semibold">{name}</span>
                <span className="text-muted block text-sm">{text}</span>
              </p>
              <p className="text-sm font-semibold">{status}</p>
            </li>
          ))}
        </ul>
      </Section>

      <CallToAction />
    </>
  );
}
