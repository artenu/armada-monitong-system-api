import { validationException } from '../common/validation.js';
import { serviceKind } from './required-docs.js';

/** "2026-12-10" / "2026-12-10T08:00" -> "2026-12-10"; selain itu undefined */
export const dayOf = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0, 10)
    : undefined;

/**
 * Tanggal selesai tidak boleh lebih awal dari Tanggal Mulai Commenced.
 * Hanya layanan yang Commenced-nya diisi & bisa dikoreksi Operasional (PBM, Kepabeanan, Fender);
 * RKBM tidak punya input Commenced, jadi tidak diblokir (frontend memberi peringatan).
 */
export const assertNotBeforeCommenced = (
  service: string,
  commencedDate: unknown,
  endDate: unknown,
  field: string,
  label: string,
) => {
  if (serviceKind(service) === 'rkbm') {
    return;
  }
  const start = dayOf(commencedDate);
  const end = dayOf(endDate);
  if (start && end && end < start) {
    throw validationException([
      {
        field,
        message: `${label} (${end}) tidak boleh lebih awal dari Tanggal Mulai Commenced (${start}).`,
      },
    ]);
  }
};
