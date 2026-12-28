import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { parseMoney } from '@/lib/money';

/** Converts form text to kobo. Reports a field error and returns undefined if it is not an amount. */
export function readAmount<T extends FieldValues>(
  form: UseFormReturn<T>,
  field: Path<T>,
): number | undefined {
  const amount = parseMoney(String(form.getValues(field)));
  if (amount === null) {
    form.setError(field, { message: 'Enter an amount, such as 2500 or 2500.50' });
    return undefined;
  }
  return amount;
}

/** The same, for an amount that may be left empty. */
export const readOptionalAmount = <T extends FieldValues>(
  form: UseFormReturn<T>,
  field: Path<T>,
) => (String(form.getValues(field)).trim() === '' ? null : readAmount(form, field));
