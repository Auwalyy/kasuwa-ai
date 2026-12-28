'use client';

import type { MessageDto } from '@kasuwa/shared-types';
import { useState } from 'react';

const LABELS = {
  image: 'Show image',
  sticker: 'Show sticker',
  audio: 'Listen',
  video: 'Watch video',
  document: 'Download file',
};
const linkClass = 'mt-1 block font-semibold underline';

/** Loads a file only when someone asks for it, which saves mobile data. */
export function Media({ media, src }: { media: NonNullable<MessageDto['media']>; src: string }) {
  const [state, setState] = useState<'closed' | 'open' | 'failed'>('closed');
  const { kind, filename } = media;
  const onError = () => setState('failed');
  if (kind === 'document') {
    return (
      <a href={src} download={filename ?? true} className={linkClass}>
        {LABELS.document}
      </a>
    );
  }
  if (state === 'closed') {
    return (
      <button type="button" className={linkClass} onClick={() => setState('open')}>
        {LABELS[kind]}
      </button>
    );
  }
  if (state === 'failed') {
    return (
      <p className="text-danger mt-1 text-sm">
        The file could not be shown. WhatsApp keeps files only for a limited time.{' '}
        <a href={src} download className="font-semibold underline">
          Try to download it
        </a>
      </p>
    );
  }
  if (kind === 'audio') return <audio controls autoPlay src={src} onError={onError} />;
  if (kind === 'video') {
    return <video controls autoPlay src={src} onError={onError} className="max-h-96" />;
  }
  return (
    // Private and never cached, so the image optimiser of Next.js cannot be used.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt="Sent by the customer"
      onError={onError}
      className="mt-2 max-h-96 rounded-lg"
    />
  );
}
