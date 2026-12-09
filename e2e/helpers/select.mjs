// Область ограничивает поле конкретным диалогом; список SDDS может быть в портале.
export async function pickSelect(scope, field, option) {
  await scope.getByRole('combobox', { name: field, exact: true }).click();
  await scope.page().getByRole('treeitem', { name: option, exact: true }).click();
}
