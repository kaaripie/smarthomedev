// Object-scoped permissions are independent of the primary role shown in navigation.
import type { RegistrySnapshot, Role } from './api/types/index.ts';

/** Учётная запись сотрудника на экране (рабочее место квартиры). */
export interface TechnicianAccount {
  id: string;
  active?: boolean;
  roles?: Role[];
}

export function technicianAccess(
  workspace: { account: TechnicianAccount; role: Role },
  registry: Pick<RegistrySnapshot, 'capabilities' | 'workers'>,
) {
  const { account, role } = workspace;
  const rights = registry.capabilities?.[role];
  const explicit = Array.isArray(account.roles)
    ? account.roles.includes('tech')
    : role === 'tech' && account.roles === undefined;
  const work = Boolean(
    account.active &&
      explicit &&
      !['admin', 'manager'].includes(role) &&
      !(
        Array.isArray(account.roles) && account.roles.some((r) => r === 'admin' || r === 'manager')
      ) &&
      (rights?.commission === true || (rights?.commission === undefined && role === 'tech')) &&
      registry.workers.some((item) => item.id === account.id),
  );
  return { work, quickClaim: work && role === 'tech' && rights?.worker === false };
}
