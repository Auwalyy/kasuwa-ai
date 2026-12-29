'use client';

import { useState } from 'react';
import { TextField } from './field';
import { FormDialog } from './form-dialog';

interface Props {
  label: string;
  title: string;
  description: string;
  onConfirm: (reason: string) => Promise<unknown>;
}

/** Like ConfirmButton, for actions that must be explained in the order history. */
export function ReasonButton({ label, title, description, onConfirm }: Props) {
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      label={label}
      title={title}
      description={description}
      danger
      onConfirm={async () => {
        await onConfirm(reason);
        setReason('');
      }}
    >
      <TextField
        label="Reason"
        required
        minLength={2}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
