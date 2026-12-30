'use client';

import type { ReportDto } from '@kasuwa/shared-types';
import { useState, type KeyboardEvent } from 'react';
import { formatMoney, formatShortMoney, niceMaximum } from '@/lib/money';
import { cn } from '@/lib/utils';

const day = (date: string, style: 'short' | 'long' = 'short') =>
  new Intl.DateTimeFormat('en-NG', {
    ...(style === 'long' && { weekday: 'short' }),
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
const orders = (count: number) => `${count} ${count === 1 ? 'order' : 'orders'} paid`;

/** One bar per day. Pointer, touch and arrow keys show a day, and the table below shows all. */
export function RevenueChart({ daily, currency }: Pick<ReportDto, 'daily' | 'currency'>) {
  const [chosen, setChosen] = useState<number | null>(null);
  const last = daily.length - 1;
  const top = niceMaximum(Math.max(...daily.map((d) => d.revenue)));
  if (top === 0)
    return <p className="text-muted text-sm">No order was fully paid in this period.</p>;

  const active = chosen === null ? undefined : daily[chosen];
  const place = chosen === null ? 0 : (chosen + 0.5) / daily.length;
  const onKeyDown = (e: KeyboardEvent) => {
    const from = chosen ?? last;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[e.key];
    if (e.key === 'Escape') setChosen(null);
    if (to === undefined) return;
    e.preventDefault();
    setChosen(Math.min(last, Math.max(0, to)));
  };
  return (
    <div>
      <div className="flex gap-2 pt-14">
        <div aria-hidden className="text-muted relative w-12 shrink-0 text-right text-xs">
          {[1, 0.5, 0].map((part) => (
            <span
              key={part}
              className="absolute right-0 translate-y-1/2"
              style={{ bottom: `${part * 100}%` }}
            >
              {formatShortMoney(top * part, currency)}
            </span>
          ))}
        </div>
        <div
          role="group"
          aria-label="Revenue per day. Use the arrow keys to move between days."
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={(e) => e.currentTarget.matches(':focus-visible') && setChosen(last)}
          onBlur={() => setChosen(null)}
          onPointerLeave={() => setChosen(null)}
          className="relative h-48 flex-1"
        >
          {[1, 0.5, 0].map((part) => (
            <div
              key={part}
              aria-hidden
              className="border-line absolute inset-x-0 border-t"
              style={{ bottom: `${part * 100}%` }}
            />
          ))}
          <div className="absolute inset-0 flex">
            {daily.map((d, i) => (
              <div
                key={d.date}
                onPointerEnter={() => setChosen(i)}
                onPointerDown={() => setChosen(i)}
                className={cn(
                  'flex h-full flex-1 items-end justify-center px-px',
                  i === chosen && 'bg-ink/5',
                )}
              >
                {d.revenue > 0 && (
                  <div
                    className="bg-chart w-full max-w-6 rounded-t"
                    style={{ height: `${(d.revenue / top) * 100}%`, minHeight: 2 }}
                  />
                )}
              </div>
            ))}
          </div>
          <div role="status">
            {active && (
              <div
                className="border-line bg-surface pointer-events-none absolute bottom-full mb-2 rounded-lg border px-3 py-1.5 text-xs whitespace-nowrap shadow-sm"
                // Moves from left-aligned to right-aligned, so it never leaves the chart.
                style={{ left: `${place * 100}%`, transform: `translateX(-${place * 100}%)` }}
              >
                <strong className="block text-sm">{formatMoney(active.revenue, currency)}</strong>
                <span className="text-muted">
                  {day(active.date, 'long')}, {orders(active.paidOrders)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
      <div aria-hidden className="text-muted mt-2 flex justify-between pl-14 text-xs">
        {[0, Math.round(last / 2), last].map((i) => (
          <span key={i}>{day(daily[i]?.date ?? '1970-01-01')}</span>
        ))}
      </div>
      <details className="mt-4 text-sm">
        <summary className="text-brand cursor-pointer font-medium">Show as a table</summary>
        <div className="mt-3 max-h-72 overflow-auto">
          <table className="w-full">
            <thead>
              <tr className="text-muted border-line border-b text-left">
                <th className="py-2 font-medium">Day</th>
                <th className="py-2 text-right font-medium">Orders paid</th>
                <th className="py-2 text-right font-medium">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {daily.toReversed().map((d) => (
                <tr key={d.date}>
                  <td className="py-2">{day(d.date, 'long')}</td>
                  <td className="py-2 text-right tabular-nums">{d.paidOrders}</td>
                  <td className="py-2 text-right tabular-nums">
                    {formatMoney(d.revenue, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
