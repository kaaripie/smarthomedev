// Модуль сценариев, привязанный к единому каталогу устройств v8.12 области template_editor.
// Экраны импортируют отсюда, чтобы каталог не дублировался.
import { DEVICE_CATALOG } from '../template_editor/device-catalog.mjs';
import { createDeviceCatalog } from './catalog.mjs';
import { createScenarioModel } from './model.mjs';
import { createScenarioEditor } from './editor.mjs';

export const scenarioCatalog = createDeviceCatalog(DEVICE_CATALOG);
export const scenarioModel = createScenarioModel(scenarioCatalog);
export const scenarioEditor = createScenarioEditor(scenarioModel);

/**
 * Хуки для TemplateEditorPage (prop `scenario`): блокировка удаления позиции,
 * подсказка при смене головного и проверка сценариев при «Применить к черновику».
 * hasScenarioHint повторяет эталон: подстрока «сценарий» в ошибках шаблона.
 */
export const templateEditorScenarioHooks = Object.freeze({
  scenariosUsing: (t, code) => scenarioModel.scenariosUsing(t, code),
  scenarioErrors: (t) => scenarioModel.templateScenarioErrors(t),
  hasScenarioHint: (t) =>
    scenarioModel.templateScenarioErrors(t).some((e) => e.includes('сценарий')),
});
