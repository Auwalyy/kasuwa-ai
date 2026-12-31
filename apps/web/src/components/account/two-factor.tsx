'use client';

import type { TwoFactorDto, TwoFactorSetupDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { saveFile } from '@/lib/download';
import { formatDate } from '@/lib/utils';
import { PasswordDialog } from './password-dialog';

const KEY = ['two-factor'];
const PATH = '/account/two-factor';

function Setup({
  setup,
  onDone,
}: {
  setup: TwoFactorSetupDto;
  onDone: (recoveryCodes: string[]) => void;
}) {
  const [code, setCode] = useState('');
  const enable = useMutation({
    mutationFn: () => api<{ recoveryCodes: string[] }>('POST', `${PATH}/enable`, { code }),
    onSuccess: ({ recoveryCodes }) => onDone(recoveryCodes),
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        enable.mutate();
      }}
    >
      <p className="text-sm">
        1. Scan this picture with an authenticator app, such as Google Authenticator, Microsoft
        Authenticator or Aegis.
      </p>
      <div className="flex flex-wrap items-center gap-5">
        <QRCodeSVG value={setup.uri} size={176} marginSize={2} title="Code for your app" />
        <div className="min-w-0 text-sm">
          <p className="text-muted">You cannot scan it? Type this key into the app:</p>
          <p data-testid="two-factor-key" className="mt-1 font-mono break-all">
            {setup.secret.match(/.{4}/g)?.join(' ')}
          </p>
        </div>
      </div>
      {enable.error && <Notice tone="error">{enable.error.message}</Notice>}
      <TextField
        label="2. Enter the 6 digits that the app shows"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        maxLength={7}
        className="max-w-40"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <Button type="submit" size="sm" pending={enable.isPending}>
        Turn on
      </Button>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="space-y-4">
      <Notice>Two-step sign-in is on. Save these recovery codes now.</Notice>
      <p className="text-sm">
        If you lose your phone, each of them lets you sign in once. We cannot show them again. Keep
        them where nobody else finds them, and not only on your phone.
      </p>
      <ul className="bg-canvas grid gap-x-6 gap-y-1 rounded-lg p-4 font-mono text-sm sm:grid-cols-2">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            saveFile(
              'kasuwa-recovery-codes.txt',
              new Blob([`KASUWA AI recovery codes. Each works once.\n\n${codes.join('\n')}\n`]),
            )
          }
        >
          Download
        </Button>
        <Button size="sm" onClick={onDone}>
          I have saved them
        </Button>
      </div>
    </div>
  );
}

function TurnOff({ onDone }: { onDone: () => Promise<unknown> }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const clear = () => {
    setPassword('');
    setCode('');
  };
  return (
    <FormDialog
      label="Turn off"
      title="Turn off two-step sign-in?"
      description="After that, your password alone is enough to sign in."
      danger
      onOpen={clear}
      onConfirm={async () => {
        await api('POST', `${PATH}/disable`, { password, code });
        clear();
        await onDone();
      }}
    >
      <TextField
        label="Your password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <TextField
        label="Code from the app, or a recovery code"
        autoComplete="one-time-code"
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
    </FormDialog>
  );
}

export function TwoFactorPanel({ children }: { children?: ReactNode }) {
  const client = useQueryClient();
  const { refresh } = useSessionActions();
  const [setup, setSetup] = useState<TwoFactorSetupDto | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const { data, error, refetch } = useQuery({
    queryKey: KEY,
    queryFn: () => api<TwoFactorDto>('GET', PATH),
  });
  const reload = async () => {
    setSetup(null);
    setCodes(null);
    await Promise.all([
      client.invalidateQueries({ queryKey: KEY }),
      client.invalidateQueries({ queryKey: ['sessions'] }),
      client.invalidateQueries({ queryKey: ['account-activity'] }),
      refresh(),
    ]);
  };

  let content: ReactNode;
  if (codes) content = <RecoveryCodes codes={codes} onDone={() => void reload()} />;
  else if (setup) content = <Setup setup={setup} onDone={setCodes} />;
  else if (error) content = <LoadError error={error} retry={() => void refetch()} />;
  else if (!data) content = <Skeleton className="h-10" />;
  else if (data.enabledAt) {
    content = (
      <div className="space-y-4">
        <Notice tone={data.recoveryCodesLeft < 3 ? 'error' : 'info'}>
          On since {formatDate(data.enabledAt)}. You have {data.recoveryCodesLeft} recovery codes
          left.
          {data.recoveryCodesLeft < 3 && ' For new ones, turn it off and on again.'}
        </Notice>
        <TurnOff onDone={reload} />
      </div>
    );
  } else if (!data.available) {
    content = <Notice>This is not available on this server yet.</Notice>;
  } else {
    content = (
      <PasswordDialog
        label="Set up"
        title="Set up two-step sign-in"
        description="You need an authenticator app on your phone. You will be signed out on other devices."
        onConfirm={async (password) =>
          setSetup(await api<TwoFactorSetupDto>('POST', `${PATH}/setup`, { password }))
        }
      />
    );
  }
  return (
    <Panel
      title="Two-step sign-in"
      description="Besides your password, you enter a code from your phone. Someone who only knows your password cannot get in."
    >
      <div className="space-y-4">
        {children}
        {content}
      </div>
    </Panel>
  );
}
