import type { CabinetState, Template } from '../types/domain.ts';
export function archivedFamily(state: Pick<CabinetState, 'templateFamilies'>, template: Template) {
  return (
    template.archived === true ||
    state.templateFamilies?.[`${template.obj}:${template.family}`]?.archived === true
  );
}
