import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { ApiError } from './api';

/** Shows server-side field errors next to their fields, and anything else above the form. */
export function showApiError<T extends FieldValues, C, O>(
  form: UseFormReturn<T, C, O>,
  error: unknown,
) {
  const known = new Set(Object.keys(form.getValues()));
  let shown = false;
  if (error instanceof ApiError) {
    for (const { path, message } of error.details) {
      if (!known.has(path)) continue;
      form.setError(path as Path<T>, { message });
      shown = true;
    }
  }
  if (!shown) {
    const message = error instanceof ApiError ? error.message : 'Something went wrong. Try again.';
    form.setError('root', { message });
  }
}
