// Минимальная декларация node:assert/strict для тестовых помощников в src (registry/zip-reader.ts).
// @types/node не подключается намеренно: глобальные типы Node не должны попадать в код браузера.
declare module 'node:assert/strict' {
  interface StrictAssert {
    equal(actual: unknown, expected: unknown, message?: string): void;
  }
  const assert: StrictAssert;
  export default assert;
}
