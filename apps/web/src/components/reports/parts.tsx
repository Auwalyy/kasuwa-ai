import type { ReactNode } from 'react';

export interface Figure {
  label: string;
  value: string;
  note?: string;
}

export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map(({ label, value, note }) => (
        <div key={label} className="border-line bg-surface flex flex-col rounded-xl border p-4">
          <dt className="text-sm font-medium">{label}</dt>
          <dd className="mt-1 text-2xl font-bold break-words">{value}</dd>
          {note && <dd className="text-muted mt-1 text-xs">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Lines of a panel: name and explanation on the left, value on the right. */
export function Lines({ items }: { items: Figure[] }) {
  return (
    <dl className="divide-line divide-y">
      {items.map(({ label, value, note }) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-3">
          <dt className="min-w-0">
            {label}
            {note && <span className="text-muted block text-sm">{note}</span>}
          </dt>
          <dd className="shrink-0 font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The first column is text, the others are numbers. Scrolls by itself on narrow screens. */
export function Table({
  label,
  head,
  rows,
}: {
  label: string;
  head: string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    // Can be reached with the keyboard, because it may have to be scrolled.
    <div className="overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted border-line border-b">
            {head.map((name, i) => (
              <th
                key={name}
                className={
                  i === 0 ? 'py-2 text-left font-medium' : 'py-2 pl-4 text-right font-medium'
                }
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-line divide-y">
          {rows.map(({ key, cells }) => (
            <tr key={key}>
              {cells.map((cell, i) => (
                <td
                  key={head[i]}
                  className={
                    i === 0
                      ? 'min-w-32 py-3'
                      : 'py-3 pl-4 text-right whitespace-nowrap tabular-nums'
                  }
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
