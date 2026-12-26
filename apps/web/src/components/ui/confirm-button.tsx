'use client';

import { useRef, useState, type ComponentProps } from 'react';
import { Button } from './button';
import { Notice } from './feedback';

interface Props {
  label: string;
  title: string;
  description: string;
  onConfirm: () => Promise<unknown>;
  size?: ComponentProps<typeof Button>['size'];
}

/** A button for actions that are hard to undo. The native dialog traps focus and closes on Esc. */
export function ConfirmButton({ label, title, description, onConfirm, size = 'sm' }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button variant="danger" size={size} onClick={() => dialog.current?.showModal()}>
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-label={title}
        className="bg-surface text-ink m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl p-6 text-left whitespace-normal backdrop:bg-black/40"
      >
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-muted mt-2 text-sm">{description}</p>
        {error && (
          <div className="mt-4">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button
            size="sm"
            className="bg-danger hover:bg-danger/90"
            pending={pending}
            onClick={() => void confirm()}
          >
            {label}
          </Button>
        </div>
      </dialog>
    </>
  );
}
