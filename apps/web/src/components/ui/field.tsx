import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

const controlClass =
  'border-control bg-surface aria-invalid:border-danger w-full rounded-lg border px-3 text-base disabled:opacity-60';

interface FieldProps {
  label: string;
  error?: string | undefined;
  hint?: string;
}

function useField({ label, error, hint }: FieldProps) {
  const id = useId();
  const note = error ?? hint;
  const wrap = (control: ReactNode) => (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {control}
      {note && (
        <p id={`${id}-note`} className={cn('text-sm', error ? 'text-danger' : 'text-muted')}>
          {note}
        </p>
      )}
    </div>
  );
  const aria = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': note ? `${id}-note` : undefined,
  };
  return { wrap, aria };
}

export function TextField({
  label,
  error,
  hint,
  className,
  ...props
}: FieldProps & ComponentProps<'input'>) {
  const { wrap, aria } = useField({ label, error, ...(hint && { hint }) });
  return wrap(<input className={cn(controlClass, 'h-11', className)} {...aria} {...props} />);
}

export function TextArea({
  label,
  error,
  hint,
  className,
  ...props
}: FieldProps & ComponentProps<'textarea'>) {
  const { wrap, aria } = useField({ label, error, ...(hint && { hint }) });
  return wrap(
    <textarea rows={4} className={cn(controlClass, 'py-2', className)} {...aria} {...props} />,
  );
}

export function SelectField({
  label,
  error,
  hint,
  className,
  options,
  ...props
}: FieldProps & ComponentProps<'select'> & { options: { value: string; label: string }[] }) {
  const { wrap, aria } = useField({ label, error, ...(hint && { hint }) });
  return wrap(
    <select className={cn(controlClass, 'h-11', className)} {...aria} {...props}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>,
  );
}
