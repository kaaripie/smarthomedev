// Object-scoped permissions are independent of the primary role shown in navigation.
export function technicianAccess(workspace, registry) {
  const { account, role } = workspace;
  const rights = registry.capabilities?.[role];
  const explicit = Array.isArray(account.roles)
    ? account.roles.includes('tech')
    : role === 'tech' && account.roles === undefined;
  const work = Boolean(
    account.active &&
      explicit &&
      !['dev', 'manager'].includes(role) &&
      !(
        Array.isArray(account.roles) && account.roles.some((r) => r === 'dev' || r === 'manager')
      ) &&
      (rights?.commission === true || (rights?.commission === undefined && role === 'tech')) &&
      registry.workers.some((item) => item.id === account.id),
  );
  return { work, quickClaim: work && role === 'tech' && rights?.worker === false };
}
