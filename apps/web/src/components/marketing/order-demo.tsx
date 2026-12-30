'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

interface Step {
  name: string;
  chat: { from: 'customer' | 'shop'; by?: string; text: string }[];
  /** What the team sees after this step. */
  record: Record<string, string>;
  note: string;
}

const STEPS: Step[] = [
  {
    name: 'Question',
    chat: [
      { from: 'customer', text: 'Good evening. Do you have the adire two-piece in size 14?' },
      {
        from: 'shop',
        by: 'AI agent',
        text: 'Good evening, Tolu. Yes, the indigo adire two-piece is in stock in size 14. It costs ₦28,500.',
      },
    ],
    record: { Customer: 'Tolu, new customer', Interest: 'Adire two-piece, size 14' },
    note: 'The price and the stock come from your product list.',
  },
  {
    name: 'Order',
    chat: [
      { from: 'customer', text: 'I will take one. Deliver to Yaba please.' },
      {
        from: 'shop',
        by: 'AI agent',
        text: 'One indigo adire two-piece, size 14, ₦28,500, to Yaba. Shall I place the order?',
      },
      { from: 'customer', text: 'Yes' },
    ],
    record: { Order: '#118, 1 item', Total: '₦28,500', Stock: '1 piece less' },
    note: 'You decide whether the agent may place orders alone or has to ask you first.',
  },
  {
    name: 'Payment',
    chat: [
      { from: 'shop', by: 'AI agent', text: 'Your order is in. You can pay with this link.' },
      { from: 'customer', text: 'I have paid' },
      {
        from: 'shop',
        by: 'AI agent',
        text: 'Thank you. Your payment of ₦28,500 is confirmed.',
      },
    ],
    record: { Payment: 'Paid', 'Confirmed by': 'Paystack, not a screenshot' },
    note: 'An order becomes paid when Paystack or Flutterwave says so, or when your team records cash or a transfer.',
  },
  {
    name: 'Delivery',
    chat: [
      { from: 'shop', by: 'Automation', text: 'Your order #118 is on its way to you.' },
      { from: 'customer', text: 'It has arrived. It is beautiful!' },
    ],
    record: { Delivery: 'Delivered to Yaba', History: '6 entries, each with name and time' },
    note: 'Packing, sending, delivery and returns are steps that your whole team can follow.',
  },
];

/** The same example from both sides: what the customer reads, and what the team gets out of it. */
export function OrderDemo() {
  const [at, setAt] = useState(0);
  const id = useId();
  const step = STEPS[at] ?? STEPS[0];
  if (!step) return null;

  function move(event: KeyboardEvent) {
    const change = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!change) return;
    event.preventDefault();
    const next = (at + change + STEPS.length) % STEPS.length;
    setAt(next);
    document.getElementById(`${id}-${next}`)?.focus();
  }

  return (
    <figure className="bg-surface text-ink border-line overflow-hidden rounded-2xl border shadow-[0_24px_60px_-30px_rgb(10_82_64/0.55)]">
      <div
        role="tablist"
        aria-label="Steps of an order"
        className="border-line grid grid-cols-4 border-b"
      >
        {STEPS.map(({ name }, i) => (
          <button
            key={name}
            id={`${id}-${i}`}
            type="button"
            role="tab"
            aria-selected={i === at}
            aria-controls={`${id}-panel`}
            tabIndex={i === at ? 0 : -1}
            onClick={() => setAt(i)}
            onKeyDown={move}
            className={cn(
              'border-b-3 px-1 py-3.5 text-sm font-semibold transition-colors focus-visible:-outline-offset-2 sm:text-base',
              i <= at ? 'border-accent' : 'border-transparent',
              i === at ? 'text-ink' : 'text-muted hover:text-ink',
            )}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${at}`}
        className="grid md:grid-cols-[1.15fr_1fr]"
      >
        <div className="bg-canvas flex flex-col gap-3 p-5 sm:p-7 md:min-h-84">
          <h3 className="text-muted text-sm font-medium">In the chat</h3>
          {step.chat.map(({ from, by, text }) => (
            <p
              key={text}
              className={cn(
                'max-w-[88%] rounded-2xl px-4 py-2.5',
                from === 'customer'
                  ? 'border-line bg-surface self-start rounded-bl-sm border'
                  : 'bg-brand-soft self-end rounded-br-sm',
              )}
            >
              <span className="text-muted block text-xs font-medium">{by ?? 'Tolu'}</span>
              {text}
            </p>
          ))}
        </div>
        <div className="border-line flex flex-col gap-4 border-t p-5 sm:p-7 md:border-t-0 md:border-l">
          <h3 className="text-muted text-sm font-medium">In your workspace</h3>
          <dl className="divide-line divide-y">
            {STEPS.slice(0, at + 1).flatMap(({ record }, i) =>
              Object.entries(record).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-2 text-sm">
                  <dt className="text-muted">{label}</dt>
                  <dd className={cn('text-right', i === at ? 'font-semibold' : 'text-muted')}>
                    {value}
                  </dd>
                </div>
              )),
            )}
          </dl>
          <p className="border-accent mt-auto border-l-3 pl-3 text-sm">{step.note}</p>
        </div>
      </div>
      <figcaption className="border-line text-muted border-t px-5 py-3 text-sm sm:px-7">
        An example with an invented customer and shop.
      </figcaption>
    </figure>
  );
}
