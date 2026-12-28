'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { WhatsAppConnectionDto } from '@kasuwa/shared-types';
import { connectWhatsAppSchema, type ConnectWhatsAppInput } from '@kasuwa/validators';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form';

interface Props {
  connection?: WhatsAppConnectionDto;
  path: string;
  onConnected: (connection: WhatsAppConnectionDto) => void;
}

export function WhatsAppForm({ connection, path, onConnected }: Props) {
  const form = useForm<ConnectWhatsAppInput>({
    resolver: zodResolver(connectWhatsAppSchema),
    defaultValues: {
      wabaId: connection?.wabaId ?? '',
      phoneNumberId: connection?.phoneNumberId ?? '',
      accessToken: '',
      appSecret: '',
    },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    try {
      const connected = await api<WhatsAppConnectionDto>('POST', path, values);
      form.reset({ ...values, accessToken: '', appSecret: '' });
      onConnected(connected);
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      {!connection && (
        <div className="text-muted space-y-2 text-sm">
          <p>You need, from Meta:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>a Meta app of your business with the WhatsApp product, switched to Live;</li>
            <li>a phone number added to it that is not in use in the WhatsApp apps;</li>
            <li>
              a permanent token of a system user with the permissions business_management,
              whatsapp_business_management and whatsapp_business_messaging.
            </li>
          </ul>
        </div>
      )}
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="WhatsApp Business Account ID"
          inputMode="numeric"
          autoComplete="off"
          error={errors.wabaId?.message}
          {...form.register('wabaId')}
        />
        <TextField
          label="Phone number ID"
          inputMode="numeric"
          autoComplete="off"
          hint="Not the phone number itself"
          error={errors.phoneNumberId?.message}
          {...form.register('phoneNumberId')}
        />
      </div>
      <TextField
        label="Access token"
        type="password"
        autoComplete="off"
        hint="Stored encrypted, and never shown again"
        error={errors.accessToken?.message}
        {...form.register('accessToken')}
      />
      <TextField
        label="App secret"
        type="password"
        autoComplete="off"
        hint="In the basic settings of the Meta app. It proves that messages really come from Meta."
        error={errors.appSecret?.message}
        {...form.register('appSecret')}
      />
      <Button type="submit" pending={isSubmitting}>
        {isSubmitting ? 'Checking with Meta…' : connection ? 'Replace' : 'Connect WhatsApp'}
      </Button>
    </form>
  );
}
