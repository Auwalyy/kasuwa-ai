'use client';

import type { SessionStateDto } from '@kasuwa/shared-types';
import { createContext, use, useState } from 'react';
import { TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';

export const StaffContext = createContext<SessionStateDto['user'] | null>(null);

/** For hiding controls. The API makes the actual decision. */
export const useIsAdmin = () => use(StaffContext)?.platformRole === 'admin';

/** Every change here needs a reason, which stays in the log. */
export function ReasonDialog({
  label,
  title,
  description,
  path,
  body,
  danger = false,
  onDone,
}: {
  label: string;
  title: string;
  description: string;
  path: string;
  body?: object;
  danger?: boolean;
  onDone: (answer: unknown) => unknown;
}) {
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      label={label}
      title={title}
      description={description}
      danger={danger}
      onConfirm={async () => {
        await onDone(await api<unknown>('POST', path, { ...body, reason }));
        setReason('');
      }}
    >
      <ReasonField value={reason} onChange={setReason} />
    </FormDialog>
  );
}

export const ReasonField = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) => (
  <TextField
    label="Reason"
    hint="It is kept in the log. The business can see it too."
    required
    minLength={5}
    maxLength={400}
    value={value}
    onChange={(e) => onChange(e.target.value)}
  />
);
