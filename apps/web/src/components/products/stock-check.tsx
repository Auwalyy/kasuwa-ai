'use client';

import type { StockMismatchDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { api } from '@/lib/api';

/** Compares quantities with the recorded changes. It cannot know what is really on the shelf. */
export function StockCheck() {
  const { business } = useBusiness();
  const check = useMutation({
    mutationFn: () => api<StockMismatchDto[]>('GET', `/businesses/${business.id}/stock-check`),
  });
  return (
    <div className="space-y-3">
      <Button variant="outline" size="sm" pending={check.isPending} onClick={() => check.mutate()}>
        Check stock records
      </Button>
      {check.error && <Notice tone="error">{check.error.message}</Notice>}
      {check.data?.length === 0 && (
        <Notice>
          Every quantity matches its history. Count your shelves to compare them with real stock.
        </Notice>
      )}
      {check.data && check.data.length > 0 && (
        <Notice tone="error">
          These quantities do not match their history:
          <ul className="mt-1 list-disc pl-5">
            {check.data.map((m) => (
              <li key={m.variantId}>
                <Link
                  href={`/dashboard/${business.id}/products/${m.productId}`}
                  className="underline"
                >
                  {m.name}
                </Link>
                : {m.quantity} in stock, {m.recorded} according to the history
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}
