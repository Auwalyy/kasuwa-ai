'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  BUSINESS_ROLES,
  ROLE_LABELS,
  canGrantRole,
  canManageMember,
  type BusinessRole,
  type InvitationDto,
  type MemberDto,
} from '@kasuwa/shared-types';
import { createInvitationSchema, type CreateInvitationInput } from '@kasuwa/validators';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { formatDate } from '@/lib/utils';

const grantable = (actor: BusinessRole) =>
  BUSINESS_ROLES.filter((r) => canGrantRole(actor, r)).map((r) => ({
    value: r,
    label: ROLE_LABELS[r],
  }));

function InviteForm() {
  const { business, role } = useBusiness();
  const client = useQueryClient();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<CreateInvitationInput>({
    resolver: zodResolver(createInvitationSchema),
    defaultValues: { email: '', role: 'sales_agent' },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setSentTo(null);
    try {
      await api('POST', `/businesses/${business.id}/invitations`, values);
      await client.invalidateQueries({ queryKey: ['invitations', business.id] });
      setSentTo(values.email);
      form.reset();
    } catch (error) {
      showApiError(form, error);
    }
  });

  return (
    <Panel
      title="Invite someone"
      description="They get an email with a link that works for 7 days."
    >
      <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
        {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
        {sentTo && <Notice>Invitation created for {sentTo}.</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Email"
            type="email"
            error={errors.email?.message}
            {...form.register('email')}
          />
          <SelectField
            label="Role"
            options={grantable(role)}
            error={errors.role?.message}
            {...form.register('role')}
          />
        </div>
        <Button type="submit" pending={isSubmitting}>
          Send invitation
        </Button>
      </form>
    </Panel>
  );
}

function PendingInvitations() {
  const { business, role } = useBusiness();
  const client = useQueryClient();
  const key = ['invitations', business.id];
  const { data, error, refetch } = useQuery({
    queryKey: key,
    queryFn: () => api<InvitationDto[]>('GET', `/businesses/${business.id}/invitations`),
  });
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data?.length) return null;
  return (
    <Panel title="Pending invitations">
      <ul className="divide-line divide-y">
        {data.map((invite) => (
          <li key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate font-medium">{invite.email}</p>
              <p className="text-muted text-sm">
                {ROLE_LABELS[invite.role]},{' '}
                {invite.expired ? 'expired' : `expires ${formatDate(invite.expiresAt)}`}
              </p>
            </div>
            {canGrantRole(role, invite.role) && (
              <ConfirmButton
                label="Revoke"
                title={`Revoke the invitation for ${invite.email}?`}
                description="The link in their email will stop working."
                onConfirm={async () => {
                  await api('DELETE', `/businesses/${business.id}/invitations/${invite.id}`);
                  await client.invalidateQueries({ queryKey: key });
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function MemberRow({ member }: { member: MemberDto }) {
  const { business, role, session, can } = useBusiness();
  const client = useQueryClient();
  const router = useRouter();
  const { refresh } = useSessionActions();
  const isSelf = member.userId === session.user.id;
  const path = `/businesses/${business.id}/members/${member.id}`;
  const manageable = can('team:manage') && canManageMember(role, member.role);

  const reload = () => client.invalidateQueries({ queryKey: ['members', business.id] });
  const changeRole = useMutation({
    mutationFn: (next: BusinessRole) => api('PATCH', path, { role: next }),
    onSettled: () => Promise.all([reload(), isSelf ? refresh() : undefined]),
  });

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {member.name} {isSelf && <span className="text-muted font-normal">(you)</span>}
          </p>
          <p className="text-muted truncate text-sm">{member.email}</p>
        </div>
        <div className="flex items-center gap-2">
          {manageable ? (
            <select
              aria-label={`Role of ${member.name}`}
              className="border-control bg-surface h-9 rounded-lg border px-2 text-sm"
              value={changeRole.isPending ? changeRole.variables : member.role}
              disabled={changeRole.isPending}
              onChange={(e) => changeRole.mutate(e.target.value as BusinessRole)}
            >
              {grantable(role).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-muted text-sm">{ROLE_LABELS[member.role]}</span>
          )}
          {isSelf ? (
            <ConfirmButton
              label="Leave"
              title={`Leave ${business.name}?`}
              description="You will lose access until someone invites you again."
              onConfirm={async () => {
                await api('POST', `/businesses/${business.id}/leave`);
                router.replace('/dashboard');
                await refresh();
              }}
            />
          ) : (
            manageable && (
              <ConfirmButton
                label="Remove"
                title={`Remove ${member.name}?`}
                description="They will lose access to this business immediately."
                onConfirm={async () => {
                  await api('DELETE', path);
                  await reload();
                }}
              />
            )
          )}
        </div>
      </div>
      {changeRole.error && (
        <p role="alert" className="text-danger mt-1 text-sm">
          {changeRole.error.message}
        </p>
      )}
    </li>
  );
}

function Members() {
  const { business } = useBusiness();
  const { data, error, refetch } = useQuery({
    queryKey: ['members', business.id],
    queryFn: () => api<MemberDto[]>('GET', `/businesses/${business.id}/members`),
  });
  return (
    <Panel title="Members">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-24" />
      ) : (
        <ul className="divide-line divide-y">
          {data.map((member) => (
            <MemberRow key={member.id} member={member} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function TeamPage() {
  const { can } = useBusiness();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Team</h1>
      {can('team:read') ? <Members /> : <Notice>Your role cannot view the team list.</Notice>}
      {can('team:invite') && (
        <>
          <PendingInvitations />
          <InviteForm />
        </>
      )}
    </div>
  );
}
