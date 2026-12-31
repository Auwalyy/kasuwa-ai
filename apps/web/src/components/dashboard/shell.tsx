'use client';

import type { BusinessMembershipDto, SessionStateDto } from '@kasuwa/shared-types';
import {
  BarChart3,
  BookOpen,
  Bot,
  CreditCard,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plug,
  Settings,
  ShoppingBag,
  Users,
  UsersRound,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { DeletionBanner } from '@/components/dashboard/business-data';
import { BillingBanner } from '@/components/billing/billing-banner';
import { Logo } from '@/components/layout/logo';
import { Button } from '@/components/ui/button';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Notifications } from './notifications';

const NAVIGATION: { label: string; icon: LucideIcon; path: string }[] = [
  { label: 'Overview', icon: LayoutDashboard, path: 'overview' },
  { label: 'Inbox', icon: Inbox, path: 'inbox' },
  { label: 'AI Agents', icon: Bot, path: 'agents' },
  { label: 'Knowledge Base', icon: BookOpen, path: 'knowledge' },
  { label: 'Customers', icon: Users, path: 'customers' },
  { label: 'Products', icon: Package, path: 'products' },
  { label: 'Orders', icon: ShoppingBag, path: 'orders' },
  { label: 'Automations', icon: Workflow, path: 'automations' },
  { label: 'Analytics', icon: BarChart3, path: 'analytics' },
  { label: 'Integrations', icon: Plug, path: 'integrations' },
  { label: 'Team', icon: UsersRound, path: 'team' },
  { label: 'Billing', icon: CreditCard, path: 'billing' },
  { label: 'Settings', icon: Settings, path: 'settings' },
];

interface Props {
  session: SessionStateDto;
  current: BusinessMembershipDto;
  children: ReactNode;
}

export function DashboardShell({ session, current, children }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const { end } = useSessionActions();
  const [open, setOpen] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const base = `/dashboard/${current.business.id}`;

  async function signOut() {
    setSignOutError(false);
    try {
      await api('POST', '/auth/logout');
      end();
    } catch {
      setSignOutError(true);
    }
  }

  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[16rem_1fr]">
      <header className="border-line bg-surface flex items-center justify-between border-b px-4 py-3 lg:hidden">
        <Logo />
        <Button
          variant="ghost"
          size="icon"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="sidebar"
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </Button>
      </header>

      <div
        id="sidebar"
        className={cn(
          'border-line bg-surface flex-col gap-4 border-r p-4 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:overflow-y-auto',
          open ? 'flex' : 'hidden',
        )}
      >
        <div className="hidden px-2 pt-1 lg:block">
          <Logo />
        </div>
        <label className="block">
          <span className="sr-only">Current business</span>
          <select
            className="border-control bg-surface h-10 w-full rounded-lg border px-2 text-sm font-semibold"
            value={current.business.id}
            onChange={(e) =>
              router.push(
                e.target.value === 'new' ? '/onboarding' : `/dashboard/${e.target.value}/overview`,
              )
            }
          >
            {session.businesses.map(({ business }) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
            <option value="new">Add a business…</option>
          </select>
        </label>

        <Notifications businessId={current.business.id} />

        <nav aria-label="Workspace">
          <ul className="space-y-0.5 text-sm">
            {NAVIGATION.map(({ label, icon: Icon, path }) => {
              const href = `${base}/${path}`;
              const active = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <li key={label}>
                  <Link
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setOpen(false)}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 font-medium',
                      active ? 'bg-brand-soft text-brand-strong' : 'hover:bg-canvas',
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-line mt-auto border-t pt-4 text-sm">
          <p className="truncate font-semibold">{session.user.name}</p>
          <p className="text-muted truncate">{session.user.email}</p>
          {session.user.platformRole && (
            <Link href="/admin" className="mt-2 inline-block font-medium underline">
              Administration
            </Link>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 -ml-3 flex"
            onClick={() => void signOut()}
          >
            <LogOut aria-hidden /> Sign out
          </Button>
          {signOutError && (
            <p role="alert" className="text-danger">
              Could not sign out. Try again.
            </p>
          )}
        </div>
      </div>

      <main className="mx-auto w-full max-w-5xl min-w-0 px-4 py-8 sm:px-8">
        <DeletionBanner />
        <BillingBanner />
        {children}
      </main>
    </div>
  );
}
