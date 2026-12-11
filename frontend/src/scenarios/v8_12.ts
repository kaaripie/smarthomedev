// Модуль сценариев, привязанный к единому каталогу устройств v8.12 области template_editor.
// Экраны импортируют отсюда, чтобы каталог не дублировался.
import { DEVICE_CATALOG } from '../template_editor/device-catalog.ts';
import { createDeviceCatalog } from './catalog.ts';
import { createScenarioModel, type ScenarioTemplate } from './model.ts';
import { createScenarioEditor } from './editor.ts';

export const scenarioCatalog = createDeviceCatalog(DEVICE_CATALOG);
export const scenarioModel = createScenarioModel(scenarioCatalog);
export const scenarioEditor = createScenarioEditor(scenarioModel);

/**
 * Хуки для TemplateEditorPage (prop `scenario`): блокировка удаления позиции,
 * подсказка при смене головного и проверка сценариев при «Применить к черновику».
 * hasScenarioHint повторяет эталон: подстрока «сценарий» в ошибках шаблона.
 */
export const templateEditorScenarioHooks = Object.freeze({
  scenariosUsing: (t: ScenarioTemplate, code: string) => scenarioModel.scenariosUsing(t, code),
  scenarioErrors: (t: ScenarioTemplate) => scenarioModel.templateScenarioErrors(t),
  hasScenarioHint: (t: ScenarioTemplate) =>
    scenarioModel.templateScenarioErrors(t).some((e) => e.includes('сценарий')),
});
