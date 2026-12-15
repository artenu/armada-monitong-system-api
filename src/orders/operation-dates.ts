import { validationException } from '../common/validation.js';
import { missingRequiredDocs, serviceKind } from './required-docs.js';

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

/**
 * Tanggal Selesai Aktual (keputusan PO 15 Des 2026), satu aturan untuk semua layanan:
 * - `actualCompleteDate`: diisi Operasional di Update Ops, baru boleh setelah dokumen wajib terbit
 *   (RKBM: SK RKBM; Kepabeanan: PEB/NPE/COO; layanan lain: dokumen wajibnya).
 * - `vesselCompleteDate`: PENANDA job selesai, hanya diisi server saat tombol Selesai ditekan.
 *   Jangan diisi dari Update Ops: job yang masih berjalan akan terbaca selesai.
 * POL (Loading) dan Tanggal Completed hanya info jadwal.
 */
export const ACTUAL_DATE_LABEL = 'Tanggal Selesai Aktual';

/**
 * Tanggal hari ini di zona waktu Indonesia paling timur (WIT, UTC+9), supaya tanggal hari ini
 * milik kantor mana pun tidak pernah dianggap masa depan.
 */
const latestToday = () =>
  new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

/** Tanggal selesai order; order lama yang belum punya field baru memakai tanggal tersimpannya */
export const actualCompleteDateOf = (
  data: Record<string, unknown>,
): string | undefined =>
  dayOf(data.actualCompleteDate) ?? dayOf(data.vesselCompleteDate);

/**
 * Tanggal untuk tombol Selesai. `fallback` = `completeDate` kiriman frontend lama, dipakai hanya bila
 * Tanggal Selesai Aktual belum diisi.
 */
export const requireCompletionDate = (
  data: Record<string, unknown>,
  fallback?: string,
): string => {
  const date = actualCompleteDateOf(data) ?? dayOf(fallback);
  if (!date) {
    throw validationException([
      {
        field: 'completeDate',
        message: `${ACTUAL_DATE_LABEL} belum diisi. Isi lewat "Update Ops" setelah dokumen wajib terbit.`,
      },
    ]);
  }
  return date;
};

/**
 * Periksa perubahan Tanggal Selesai Aktual dari Update Ops dan kembalikan field yang ikut disimpan.
 * Wajib diisi begitu dokumen wajib lengkap. Kiriman tanpa field ini (frontend lama) tidak diperiksa;
 * tombol Selesai tetap mewajibkannya.
 * Tanggal yang dikirim ulang tanpa perubahan tidak diperiksa, supaya order lama tetap bisa disimpan.
 * Bila job sudah selesai, vesselCompleteDate dan tanggal akhir muat/bongkar yang sama ikut pindah.
 */
export const resolveActualDateChange = (
  service: string,
  stored: Record<string, unknown>,
  changes: Record<string, unknown>,
): Record<string, string | null> => {
  if (!('actualCompleteDate' in changes)) {
    return {};
  }
  const field = 'actualCompleteDate';
  const next = dayOf(changes.actualCompleteDate);
  const finishedAt = dayOf(stored.vesselCompleteDate);
  const merged = { ...stored, ...changes };
  const missing = missingRequiredDocs(service, merged);
  if (!next) {
    if (finishedAt) {
      throw validationException([
        {
          field,
          message: `${ACTUAL_DATE_LABEL} tidak boleh dikosongkan karena pekerjaan sudah selesai.`,
        },
      ]);
    }
    if (missing.length === 0) {
      throw validationException([
        {
          field,
          message: `${ACTUAL_DATE_LABEL} wajib diisi karena dokumen sudah lengkap.`,
        },
      ]);
    }
    return { actualCompleteDate: null };
  }
  if (next === actualCompleteDateOf(stored)) {
    return { actualCompleteDate: next };
  }
  if (missing.length > 0) {
    throw validationException([
      {
        field,
        message: `${ACTUAL_DATE_LABEL} baru bisa diisi setelah dokumen terbit. Belum diunggah: ${missing.join(', ')}.`,
      },
    ]);
  }
  if (next > latestToday()) {
    throw validationException([
      { field, message: `${ACTUAL_DATE_LABEL} tidak boleh di masa depan.` },
    ]);
  }
  assertNotBeforeCommenced(
    service,
    merged.commencedDate,
    next,
    field,
    ACTUAL_DATE_LABEL,
  );
  if (!finishedAt) {
    return { actualCompleteDate: next };
  }
  const endFields = (['loadingEndDate', 'dischargeEndDate'] as const).filter(
    (key) => dayOf(merged[key]) === finishedAt,
  );
  return {
    actualCompleteDate: next,
    vesselCompleteDate: next,
    ...Object.fromEntries(endFields.map((key) => [key, next])),
  };
};
