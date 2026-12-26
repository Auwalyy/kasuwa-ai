'use client';

import type { BusinessMembershipDto, Permission, SessionStateDto } from '@kasuwa/shared-types';
import { createContext, use } from 'react';

interface BusinessContextValue extends BusinessMembershipDto {
  session: SessionStateDto;
}

export const BusinessContext = createContext<BusinessContextValue | null>(null);

export function useBusiness() {
  const value = use(BusinessContext);
  if (!value) throw new Error('useBusiness must be used inside the dashboard layout');
  return {
    ...value,
    /** For hiding controls. The API makes the actual decision. */
    can: (permission: Permission) => value.permissions.includes(permission),
  };
}
