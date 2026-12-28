import type { Page } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';

/** Case-insensitive "contains" filter. User input is escaped, so it cannot inject a pattern. */
export const contains = (text: string) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/** Turns `limit + 1` rows, sorted by _id descending, into a page. */
export function toPage<R extends { _id: Types.ObjectId }, T>(
  rows: R[],
  limit: number,
  map: (row: R) => T,
): Page<T> {
  const items = rows.slice(0, limit);
  return {
    items: items.map(map),
    nextCursor: rows.length > limit ? (items.at(-1)?._id.toString() ?? null) : null,
  };
}
