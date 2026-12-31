'use client';

import type { AccountExportDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { saveFile } from '@/lib/download';
import { PasswordDialog } from './password-dialog';

export function MyDataPanel() {
  const session = useSessionActions();
  const save = useMutation({
    mutationFn: () => api<AccountExportDto>('GET', '/account/export'),
    onSuccess: (data) =>
      saveFile(
        'kasuwa-account.json',
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      ),
  });
  return (
    <Panel
      title="Your account"
      description="This is about you as a person, not about the business. Your name stays in the history of the businesses you worked for."
    >
      <div className="space-y-4">
        {save.error && <Notice tone="error">{save.error.message}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            pending={save.isPending}
            onClick={() => save.mutate()}
          >
            Download my data
          </Button>
          <PasswordDialog
            label="Delete my account"
            title="Delete your account?"
            description="This happens at once and cannot be undone. You leave all businesses. If you are the only owner of one, make someone else an owner first."
            danger
            onConfirm={async (password) => {
              await api('POST', '/account/delete', { password });
              session.end();
            }}
          />
        </div>
      </div>
    </Panel>
  );
}
