import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Pricing' };

const plans = [
  ['Starter', '₦10,000', 'For one person selling online'],
  ['Growth', '₦30,000', 'For a growing sales team'],
  ['Business', '₦75,000', 'For established retailers'],
  ['Enterprise', 'Custom', 'For larger organisations'],
];

export default function PricingPage() {
  return (
    <section className="mx-auto max-w-6xl px-6 pt-16">
      <h1 className="text-4xl font-bold tracking-tight">Planned pricing</h1>
      <p className="text-muted mt-4 max-w-xl text-lg">
        Accounts are free while KASUWA AI is in development. These are the monthly prices we plan to
        launch with, and they may change.
      </p>
      <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map(([name, price, audience]) => (
          <li key={name} className="border-line bg-surface rounded-xl border p-6">
            <h2 className="font-semibold">{name}</h2>
            <p className="mt-3 text-3xl font-bold">{price}</p>
            <p className="text-muted mt-3 text-sm">{audience}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
