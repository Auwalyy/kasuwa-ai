'use client';

import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useBusiness } from './business-context';

export function SupportAccessPanel() {
  const { business } = useBusiness();
  const { refresh } = useSessionActions();
  const { supportAccessUntil: until } = business;
  const change = useMutation({
    mutationFn: (hours: number) =>
      api('POST', `/businesses/${business.id}/support-access`, { hours }),
    onSuccess: refresh,
  });
  // The page is not reloaded at the exact end, and the server decides in any case.
  const isOpen = until !== null && until > new Date().toISOString();
  return (
    <Panel
      title="Help from KASUWA AI"
      description="If you ask us for help, you can let our support see technical details for some time: errors, and who changed what. We never see what your customers write. Each time we look, it appears under Recent activity."
    >
      <div className="space-y-4">
        {change.error && <Notice tone="error">{change.error.message}</Notice>}
        {isOpen ? (
          <>
            <Notice>Our support can see technical details until {formatDateTime(until)}.</Notice>
            <Button
              variant="outline"
              size="sm"
              pending={change.isPending}
              onClick={() => change.mutate(0)}
            >
              End access now
            </Button>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            {[24, 72].map((hours) => (
              <Button
                key={hours}
                variant="outline"
                size="sm"
                disabled={change.isPending}
                onClick={() => change.mutate(hours)}
              >
                Allow for {hours} hours
              </Button>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
