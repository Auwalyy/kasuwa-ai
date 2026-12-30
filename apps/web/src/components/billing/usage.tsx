import {
  PLAN_LIMITS,
  type BillingUsageDto,
  type PlanDto,
  type PlanLimits,
} from '@kasuwa/shared-types';
import { LIMIT_LABELS, count } from '@/lib/billing';
import { cn } from '@/lib/utils';

export function Usage({ usage, limits }: { usage: BillingUsageDto; limits: PlanLimits | null }) {
  return (
    <ul className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
      {PLAN_LIMITS.map((name) => {
        const used = usage[name];
        const limit = limits?.[name] ?? null;
        const isFull = limit !== null && used >= limit;
        return (
          <li key={name} className="text-sm">
            <p className="flex justify-between gap-4">
              <span className="font-medium">{LIMIT_LABELS[name]}</span>
              <span className={cn('tabular-nums', isFull && 'text-danger font-semibold')}>
                {count(used)}
                {limit === null ? ' used' : ` of ${count(limit)}`}
              </span>
            </p>
            {/* The numbers above say the same, so the bar is only decoration. */}
            {limit !== null && (
              <div aria-hidden className="bg-line mt-2 h-2 overflow-hidden rounded-full">
                <div
                  className={cn('h-full rounded-full', isFull ? 'bg-danger' : 'bg-chart')}
                  style={{ width: `${limit === 0 ? 0 : Math.min(100, (used / limit) * 100)}%` }}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function PlanLimitsList({ limits }: Pick<PlanDto, 'limits'>) {
  return (
    <ul className="space-y-1.5 text-sm">
      {PLAN_LIMITS.map((name) => (
        <li key={name} className="flex justify-between gap-3">
          <span className="text-muted">{LIMIT_LABELS[name]}</span>
          <span className="font-semibold whitespace-nowrap tabular-nums">
            {limits[name] === null ? 'As agreed' : count(limits[name])}
          </span>
        </li>
      ))}
    </ul>
  );
}
