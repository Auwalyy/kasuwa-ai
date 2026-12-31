'use client';

import { useState } from 'react';
import { TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';

/** For actions that an unlocked computer alone must not allow. */
export function PasswordDialog({
  label,
  title,
  description,
  danger = false,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  danger?: boolean;
  onConfirm: (password: string) => Promise<unknown>;
}) {
  const [password, setPassword] = useState('');
  return (
    <FormDialog
      label={label}
      title={title}
      description={description}
      danger={danger}
      onOpen={() => setPassword('')}
      onConfirm={async () => {
        await onConfirm(password);
        setPassword('');
      }}
    >
      <TextField
        label="Your password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
    </FormDialog>
  );
}
