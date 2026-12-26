'use client';

import { Button } from '@/components/ui/button';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-6 py-24 text-center">
      <h1 className="text-2xl font-bold">This page stopped working</h1>
      <p className="text-muted mt-2 mb-6">Your data is safe. Try loading the page again.</p>
      <Button onClick={reset}>Reload page</Button>
    </main>
  );
}
