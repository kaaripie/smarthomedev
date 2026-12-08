export function headProgress(items) {
  const invalid =
    !Array.isArray(items) ||
    items.some((item) => typeof item?.code !== 'string' || !item.code.trim()) ||
    new Set(items.map((item) => item.code)).size !== items.length;
  if (invalid) {
    return { valid: false, total: 0, bound: 0, verified: 0, marked: 0, remaining: [] };
  }
  const remaining = [];
  let bound = 0;
  let verified = 0;
  let marked = 0;
  for (const item of items) {
    if (!item.token) {
      remaining.push({ code: item.code, action: 'Подтвердить привязку экземпляра' });
      continue;
    }
    bound++;
    if (item.verified !== true) {
      remaining.push({ code: item.code, action: 'Сверить модель и S/N с корпусом' });
      continue;
    }
    verified++;
    if (item.marked !== true) {
      remaining.push({ code: item.code, action: 'Подтвердить маркировку устройства и слота' });
      continue;
    }
    marked++;
  }
  return { valid: true, total: items.length, bound, verified, marked, remaining };
}
