'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';

/** Development only. The production API does not have this endpoint. */
export function Simulator() {
  const { business } = useBusiness();
  const [phone, setPhone] = useState('08031234567');
  const [name, setName] = useState('Test customer');
  const [text, setText] = useState('How much is this?');
  const send = useMutation({
    mutationFn: () =>
      api('POST', `/businesses/${business.id}/simulated-messages`, { phone, name, text }),
  });
  return (
    <details className="border-line rounded-lg border border-dashed p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Simulate a customer (development)</summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <TextField
          label="Customer phone"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <TextField label="Customer name" value={name} onChange={(e) => setName(e.target.value)} />
        <TextField
          label="Customer message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={send.error?.message}
        />
        <Button type="submit" size="sm" variant="outline" pending={send.isPending}>
          Simulate message
        </Button>
      </form>
    </details>
  );
}
