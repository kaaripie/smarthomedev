export function archivedFamily(state, template) {
  return (
    template.archived === true ||
    state.templateFamilies?.[`${template.obj}:${template.family}`]?.archived === true
  );
}
