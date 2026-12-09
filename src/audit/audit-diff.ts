export type FieldChanges = Record<string, { from: unknown; to: unknown }>;

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

/**
 * Field yang berubah antara data lama dan baru, untuk detail audit log
 * (mis. edit Master PNBP: { pbmPerTon: { from: 62.31, to: 47.13 } }).
 * Data baru (create) tercatat dengan from = null.
 */
export const changedFields = (
  before: unknown,
  after: unknown,
  ignore: readonly string[] = ['id'],
): FieldChanges => {
  const a = asRecord(before);
  const b = asRecord(after);
  const changes: FieldChanges = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (ignore.includes(key)) continue;
    if (JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
    changes[key] = { from: a[key] ?? null, to: b[key] ?? null };
  }
  return changes;
};
