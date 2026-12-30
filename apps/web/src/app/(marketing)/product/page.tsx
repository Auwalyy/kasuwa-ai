import type { Metadata } from 'next';
import { CallToAction, PageIntro } from '@/components/marketing/parts';

export const metadata: Metadata = {
  title: 'Product',
  description: 'Inbox, AI agents, orders, payments, automations and figures in one workspace.',
};

const AREAS: { name: string; intro: string; points: string[]; note?: string }[] = [
  {
    name: 'Inbox',
    intro: 'All conversations in one place, for the whole team.',
    points: [
      'Assign a conversation, so that each customer has one contact',
      'Private notes that the customer never sees',
      'Customer details and earlier orders next to the chat',
      'Follow-ups that remind you at the right time',
    ],
    note: 'WhatsApp is built, but not yet proven with real accounts.',
  },
  {
    name: 'AI agents',
    intro: 'Answers for customers, and a helper for your team.',
    points: [
      'Prices and stock from your products, policies from your documents',
      'Orders and payment links with your approval, or without if you prefer',
      'A handover to a person, with the reason',
      'What each answer cost, and a monthly limit',
    ],
    note: 'Agents make mistakes, as people do. Test yours before you activate it, and look at its conversations.',
  },
  {
    name: 'Orders',
    intro: 'The whole way of an order, from the first item to a return.',
    points: [
      'Sizes and colours, each with its own price and stock',
      'Deposits, balances, refunds and returns',
      'Packed, on its way, delivered or not delivered',
      'A history that nobody can edit',
    ],
  },
  {
    name: 'Payments',
    intro: 'Your customers pay you directly. We never hold their money.',
    points: [
      'Payment links into your own Paystack or Flutterwave account',
      'Confirmed by the provider, never by a screenshot',
      'Cash and transfers, recorded by someone with permission',
      'A warning if an amount is too small, too large or paid twice',
    ],
    note: 'Payment links work in the test mode of Paystack. They are not yet proven with live accounts.',
  },
  {
    name: 'Automations',
    intro: 'Small jobs that happen by themselves, within clear limits.',
    points: [
      'Remind a customer of an unpaid order',
      'Say thank you after a delivery',
      'Tell a manager when nobody has answered',
      'Customers who write STOP are left in peace',
    ],
  },
  {
    name: 'Figures and team',
    intro: 'What you sold, and who may do what.',
    points: [
      'Revenue from paid orders only',
      'What was answered late, and where sales got lost',
      'Roles for owners, managers, sales and support',
      'Several businesses in one account, each fully separate',
    ],
  },
];

export default function ProductPage() {
  return (
    <>
      <PageIntro title="One workspace for the work behind every chat">
        <p>
          Selling in a chat is quick. The work after it is not: stock, payment, delivery, and who
          promised what. KASUWA AI keeps that work together.
        </p>
      </PageIntro>
      <div className="mx-auto max-w-6xl px-6 pt-10">
        {AREAS.map(({ name, intro, points, note }) => (
          <section
            key={name}
            className="border-line grid gap-x-12 gap-y-5 border-t py-12 md:grid-cols-[2fr_3fr]"
          >
            <div>
              <h2 className="text-2xl font-bold tracking-tight">{name}</h2>
              <p className="text-muted mt-2 text-lg">{intro}</p>
            </div>
            <div>
              <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                {points.map((point) => (
                  <li key={point} className="border-accent border-l-3 pl-3">
                    {point}
                  </li>
                ))}
              </ul>
              {note && <p className="text-muted mt-6 text-sm">{note}</p>}
            </div>
          </section>
        ))}
      </div>
      <CallToAction />
    </>
  );
}
