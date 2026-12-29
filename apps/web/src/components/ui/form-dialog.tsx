'use client';

import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Button } from './button';
import { Notice } from './feedback';

interface Props {
  label: string;
  title: string;
  description?: string;
  variant?: ComponentProps<typeof Button>['variant'];
  /** Marks actions that are hard to undo. */
  danger?: boolean;
  disabled?: boolean;
  onOpen?: () => void;
  onConfirm: () => Promise<unknown>;
  children: ReactNode;
}

/** A button that asks for details first. The native dialog traps focus and closes on Esc. */
export function FormDialog({
  label,
  title,
  description,
  variant = 'outline',
  danger,
  disabled,
  onOpen,
  onConfirm,
  children,
}: Props) {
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
      <Button
        variant={danger ? 'danger' : variant}
        size="sm"
        onClick={() => {
          setError(null);
          onOpen?.();
          dialog.current?.showModal();
        }}
      >
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-label={title}
        className="bg-surface text-ink m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] rounded-xl p-6 backdrop:bg-black/40"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <h2 className="text-lg font-semibold">{title}</h2>
          {description && <p className="text-muted text-sm">{description}</p>}
          {error && <Notice tone="error">{error}</Notice>}
          {children}
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => dialog.current?.close()}>
              Close
            </Button>
            <Button
              type="submit"
              size="sm"
              className={danger ? 'bg-danger hover:bg-danger/90' : ''}
              pending={pending}
              disabled={disabled ?? false}
            >
              {label}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
