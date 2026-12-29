import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

const available = [
  ['Customers, products and orders', 'One place for your catalogue, stock and sales.'],
  ['A shared inbox', 'Assignment, private notes and live updates, for the whole team.'],
  [
    'Orders you can trust',
    'Deposits, delivery steps, returns and refunds, each with a full history.',
  ],
  ['Automations', 'Payment reminders, thank-you messages and alerts, within clear limits.'],
  ['A workspace per business', 'Run several businesses from one account, each fully separate.'],
  ['Roles for your team', 'Decide who can change settings, invite people or only look.'],
  ['A record of every change', 'See who changed what, and when.'],
];
const building = [
  // Built, but not yet proven with real accounts.
  ['AI sales and support agents', 'Answers grounded in your own prices, stock and policies.'],
  ['WhatsApp, Instagram and web chat', 'Connected through the official Meta platforms.'],
  ['Payment links', 'Paid status confirmed by Paystack or Flutterwave, never by screenshot.'],
];

function Features({ title, items }: { title: string; items: string[][] }) {
  return (
    <section className="mx-auto mt-20 max-w-6xl px-6">
      <h2 className="text-2xl font-bold">{title}</h2>
      <dl className="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-2">
        {items.map(([name, text]) => (
          <div key={name} className="border-line border-t pt-4">
            <dt className="font-semibold">{name}</dt>
            <dd className="text-muted mt-1">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function HomePage() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-6 pt-16 sm:pt-24">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl">
          From customer conversation to completed order
        </h1>
        <p className="text-muted mt-6 max-w-xl text-lg">
          KASUWA AI helps social-commerce businesses turn customer conversations into organised,
          verified and fulfilled orders. It is in development, for fashion sellers in Lagos first.
        </p>
        <Link href="/register" className={buttonVariants({ className: 'mt-8' })}>
          Create your workspace
        </Link>
      </section>
      <Features title="Available now" items={available} />
      <Features title="In development" items={building} />
    </>
  );
}
