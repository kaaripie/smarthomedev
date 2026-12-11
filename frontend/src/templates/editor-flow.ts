// Чистые правила перехода «список → редактор → назад» (без React, для тестов и сервера).
import type {
  TemplateFamilyItem,
  TemplateFamilyList,
  TemplateVersionItem,
} from '../api/types/index.ts';

/** Последняя опубликованная версия семейства, кроме удаляемой (proto requestDeleteDraft). */
export function previousPublished(list: Pick<TemplateFamilyList, 'families'>, templateId: string) {
  const family = list.families.find((item) => item.versions.some((v) => v.id === templateId));
  if (!family) return { family: null, version: null, previous: null };
  const version = family.versions.find((v) => v.id === templateId);
  const previous =
    family.versions
      .filter((v) => v.status === 'published' && v.id !== templateId)
      .sort((a, b) => b.version - a.version)[0] || null;
  return { family, version, previous };
}

/** Тексты диалога «Удалить черновик» – дословно proto requestDeleteDraft (страница editor). */
export function deleteDraftTexts({
  family,
  version,
  previous,
  dirty,
}: {
  family: Pick<TemplateFamilyItem, 'name'>;
  version: Pick<TemplateVersionItem, 'version'>;
  previous: Pick<TemplateVersionItem, 'version'> | null;
  dirty?: boolean;
}) {
  return [
    `Удалить черновик «${family.name}», v${version.version}${
      dirty ? ' вместе с несохранёнными изменениями' : ''
    }?`,
    previous
      ? `Откроется опубликованная версия v${previous.version}. Она и назначения квартир останутся без изменений.`
      : 'У этого шаблона ещё нет опубликованной версии. Черновик будет удалён, откроется список шаблонов.',
  ];
}
