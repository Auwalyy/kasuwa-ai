'use client';

import type { CustomerDto, OrderDetailDto, ProductDto, VariantDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { DeliveryFields, NO_DETAILS } from '@/components/orders/delivery-panel';
import { Picker } from '@/components/orders/picker';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/list';
import { ApiError, api } from '@/lib/api';
import { formatMoney, parseMoney } from '@/lib/money';

interface Line {
  variant: VariantDto;
  name: string;
  quantity: number;
}

const rowClass =
  'hover:bg-canvas flex w-full flex-wrap justify-between gap-x-4 px-3 py-2.5 text-left text-sm disabled:opacity-60';

function OrderForm() {
  const { business } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  const params = useSearchParams();
  const preselected = params.get('customer');
  const conversationId = params.get('conversation');
  // One key per intended order: pressing the button again after a lost connection is safe.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [chosen, setChosen] = useState<CustomerDto | null | undefined>();
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState('');
  const [deliveryFee, setDeliveryFee] = useState('');
  const [delivery, setDelivery] = useState(NO_DETAILS);
  const [note, setNote] = useState('');

  const linked = useQuery({
    queryKey: ['customer', business.id, preselected],
    queryFn: () => api<CustomerDto>('GET', `/businesses/${business.id}/customers/${preselected}`),
    enabled: preselected !== null && chosen === undefined,
  });
  const customer = chosen === undefined ? linked.data : chosen;

  const money = (amount: number) => formatMoney(amount, business.currency);
  const discountAmount = discount.trim() ? parseMoney(discount) : 0;
  const feeAmount = deliveryFee.trim() ? parseMoney(deliveryFee) : 0;
  const subtotal = lines.reduce(
    (sum, l) => sum + (l.variant.salePrice ?? l.variant.price) * l.quantity,
    0,
  );
  const amountsValid = discountAmount !== null && feeAmount !== null && discountAmount <= subtotal;
  const linesValid =
    lines.length > 0 && lines.every((l) => Number.isInteger(l.quantity) && l.quantity > 0);

  const create = useMutation({
    mutationFn: () =>
      api<OrderDetailDto>('POST', `/businesses/${business.id}/orders`, {
        idempotencyKey,
        customerId: customer?.id,
        items: lines.map((l) => ({ variantId: l.variant.id, quantity: l.quantity })),
        discount: discountAmount,
        deliveryFee: feeAmount,
        ...delivery,
        note,
        // The conversation belongs to the customer it was opened with.
        ...(conversationId && customer?.id === preselected && { conversationId }),
      }),
    onSuccess: async (order) => {
      await Promise.all(
        ['orders', 'products', 'product', 'customers', 'sales-summary', 'operations'].map(
          (resource) => client.invalidateQueries({ queryKey: [resource, business.id] }),
        ),
      );
      router.replace(`/dashboard/${business.id}/orders/${order.id}`);
    },
    onError: (error) => {
      // The earlier attempt did go through, and the form was changed since. Start a new order.
      if (error instanceof ApiError && error.code === 'IDEMPOTENCY_CONFLICT') {
        setIdempotencyKey(crypto.randomUUID());
      }
    },
  });
  const conflict = create.error instanceof ApiError && create.error.code === 'IDEMPOTENCY_CONFLICT';

  /** An error about the previous selection would be misleading once the selection changes. */
  const changeLines = (next: Line[]) => {
    create.reset();
    setLines(next);
  };
  const setQuantity = (id: string, quantity: number) =>
    changeLines(lines.map((l) => (l.variant.id === id ? { ...l, quantity } : l)));

  return (
    <div className="space-y-6">
      <PageHeader title="New order" />
      <Panel title="Customer">
        {customer ? (
          <div className="flex items-center justify-between gap-4">
            <p>
              <span className="font-medium">{customer.name}</span>{' '}
              <span className="text-muted">{customer.phone}</span>
            </p>
            <Button variant="outline" size="sm" onClick={() => setChosen(null)}>
              Change
            </Button>
          </div>
        ) : (
          <Picker<CustomerDto>
            label="Find a customer"
            placeholder="Name, phone or email"
            resource="customers"
            empty={
              <>
                No customers found.{' '}
                <Link
                  href={`/dashboard/${business.id}/customers/new`}
                  className="text-brand underline"
                >
                  Add a customer
                </Link>
              </>
            }
          >
            {(c) => (
              <button type="button" className={rowClass} onClick={() => setChosen(c)}>
                <span className="font-medium">{c.name}</span>
                <span className="text-muted">{c.phone ?? c.email}</span>
              </button>
            )}
          </Picker>
        )}
      </Panel>

      <Panel title="Products">
        {lines.length > 0 && (
          <ul className="divide-line mb-5 divide-y">
            {lines.map(({ variant, name, quantity }) => (
              <li key={variant.id} className="flex flex-wrap items-end justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{name}</p>
                  <p className="text-muted text-sm">
                    {money(variant.salePrice ?? variant.price)} each, {variant.quantity} in stock
                  </p>
                </div>
                <div className="flex items-end gap-2">
                  <div className="w-24">
                    <TextField
                      label="Quantity"
                      type="number"
                      min={1}
                      step={1}
                      value={quantity || ''}
                      onChange={(e) => setQuantity(variant.id, Number(e.target.value))}
                    />
                  </div>
                  <Button
                    variant="danger"
                    aria-label={`Remove ${name}`}
                    onClick={() => changeLines(lines.filter((l) => l.variant.id !== variant.id))}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Picker<ProductDto>
          label="Add a product"
          placeholder="Name, category or SKU"
          resource="products"
          empty="No products found."
        >
          {(product) =>
            product.variants.map((variant) => {
              const name =
                variant.name === 'Default' ? product.name : `${product.name}, ${variant.name}`;
              const added = lines.some((l) => l.variant.id === variant.id);
              return (
                <button
                  key={variant.id}
                  type="button"
                  className={rowClass}
                  disabled={added || variant.quantity === 0}
                  onClick={() => changeLines([...lines, { variant, name, quantity: 1 }])}
                >
                  <span className="font-medium">{name}</span>
                  <span className="text-muted">
                    {money(variant.salePrice ?? variant.price)},{' '}
                    {added
                      ? 'added'
                      : variant.quantity === 0
                        ? 'out of stock'
                        : `${variant.quantity} in stock`}
                  </span>
                </button>
              );
            })
          }
        </Picker>
      </Panel>

      <Panel title="Delivery and total">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Discount (optional)"
              inputMode="decimal"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              error={
                discountAmount === null
                  ? 'Enter an amount, such as 500'
                  : discountAmount > subtotal
                    ? 'The discount is larger than the order'
                    : undefined
              }
            />
            <TextField
              label="Delivery fee (optional)"
              inputMode="decimal"
              value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              error={feeAmount === null ? 'Enter an amount, such as 2500' : undefined}
            />
          </div>
          <DeliveryFields value={delivery} onChange={setDelivery} />
          <TextArea
            label="Note (optional)"
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="flex justify-between text-lg font-semibold">
            <span>Total</span>
            <span className="tabular-nums">
              {amountsValid ? money(subtotal - discountAmount + feeAmount) : 'Check the amounts'}
            </span>
          </p>
          {create.error && (
            <Notice tone="error">
              {conflict
                ? 'Your previous attempt may have created an order. Check the order list before trying again.'
                : create.error.message}
            </Notice>
          )}
          <Button
            pending={create.isPending}
            disabled={!customer || !linesValid || !amountsValid}
            onClick={() => create.mutate()}
          >
            Create order
          </Button>
        </div>
      </Panel>
    </div>
  );
}

export default function NewOrderPage() {
  return (
    <Suspense>
      <OrderForm />
    </Suspense>
  );
}
