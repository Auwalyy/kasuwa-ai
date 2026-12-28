'use client';

import { useRef, useState } from 'react';
import { Button } from './button';
import { Notice } from './feedback';
import { TextField } from './field';

interface Props {
  label: string;
  title: string;
  description: string;
  onConfirm: (reason: string) => Promise<unknown>;
}

/** Like ConfirmButton, for actions that must be explained in the order history. */
export function ReasonButton({ label, title, description, onConfirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await onConfirm(reason);
      dialog.current?.close();
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button variant="danger" size="sm" onClick={() => dialog.current?.showModal()}>
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-label={title}
        className="bg-surface text-ink m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl p-6 backdrop:bg-black/40"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-muted text-sm">{description}</p>
          {error && <Notice tone="error">{error}</Notice>}
          <TextField
            label="Reason"
            required
            minLength={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => dialog.current?.close()}>
              Close
            </Button>
            <Button
              type="submit"
              size="sm"
              className="bg-danger hover:bg-danger/90"
              pending={pending}
            >
              {label}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
