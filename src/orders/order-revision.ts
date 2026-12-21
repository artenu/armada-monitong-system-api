import { ConflictException } from '@nestjs/common';
import { validationException } from '../common/validation.js';
import { type FleetPair, orderFleetPairs } from './fleet-pairs.js';
import { isRevision, type RevisionTarget } from './order-workflow.js';
import { missingRequiredDocs, serviceKind } from './required-docs.js';

/**
 * Kembalikan untuk revisi (keputusan 21 Des 2026): Finance mengembalikan order "Siap Ditagihkan" yang
 * datanya salah ke Operasional atau Sales dengan alasan. Tim tujuan memperbaiki datanya sendiri lalu
 * mengirim balik ke Finance; dokumen dan riwayat tetap tersimpan.
 */

/** Field revisi yang sedang berjalan; dikosongkan saat revisi selesai (riwayatnya ada di audit) */
export const CLEARED_REVISION = {
  revisionTarget: null,
  revisionReason: null,
  revisionRequestedBy: null,
  revisionRequestedAt: null,
  /** Alasan untuk Operasional yang menunggu Sales selesai (dikembalikan ke kedua tim) */
  revisionOpsReason: null,
} as const;

/** Hasil kerja Operasional yang tidak boleh ditimpa saat Sales merevisi data order */
const OPS_RESULT_KEYS: readonly string[] = [
  'finalDsr',
  'actualCompleteDate',
  'vesselCompleteDate',
  'position',
  'positionUpdatedAt',
  'positionHistory',
];

/** Hasil Operasional di tiap pasangan armada */
const PAIR_RESULT_KEYS: readonly string[] = [
  'finalDsr',
  'finalDsrDocName',
  'finalDsrDocUrl',
  'position',
  'positionUpdatedAt',
  'positionHistory',
];

const norm = (v: unknown) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '';
const pairKey = (p: FleetPair) => `${norm(p.tugBoat)}|${norm(p.barge)}`;
const isFilled = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const dataOf = (order: { data: unknown }) =>
  (order.data ?? {}) as Record<string, unknown>;

/**
 * Setelah Sales selesai merevisi: field untuk meneruskan order ke Operasional, atau `null` bila
 * order bisa langsung kembali ke Finance. Diteruskan bila Finance mengembalikannya ke kedua tim,
 * atau bila perbaikan Sales membuat hasil Operasional belum lengkap.
 */
export const forwardToOps = (
  order: { service: string; data: unknown },
  salesName: string,
) => {
  const data = dataOf(order);
  const missing = missingOpsResults(order.service, data);
  const missingText = `Perlu dilengkapi Operasional: ${missing.join(', ')}.`;
  const opsReason = data.revisionOpsReason;
  if (typeof opsReason === 'string' && opsReason) {
    // Peminta tetap Finance yang mengembalikan order
    return {
      revisionTarget: 'Operasional',
      revisionReason:
        missing.length > 0 ? `${opsReason} (${missingText})` : opsReason,
      revisionOpsReason: null,
    };
  }
  return missing.length > 0
    ? {
        revisionTarget: 'Operasional',
        revisionReason: `Data sudah diperbaiki Sales. ${missingText}`,
        revisionRequestedBy: salesName,
        revisionRequestedAt: new Date().toISOString(),
      }
    : null;
};

/** Revisi hanya boleh diselesaikan tim yang dituju Finance */
export const assertRevisionTarget = (
  order: { orderNo: string; status: string; data: unknown },
  target: RevisionTarget,
) => {
  const actual = dataOf(order).revisionTarget;
  if (isRevision(order.status) && actual !== target) {
    throw new ConflictException(
      `Order ${order.orderNo} dikembalikan ke ${String(actual)} untuk revisi, bukan ke ${target}.`,
    );
  }
};

/**
 * Daftar armada baru dari Sales dengan hasil Operasional yang sudah ada. Baris dicocokkan dari nama
 * tug boat + tongkang; bila hanya namanya yang dikoreksi (jumlah baris sama), dari urutannya.
 */
const mergeFleetPairs = (
  stored: FleetPair[],
  incoming: FleetPair[],
): FleetPair[] => {
  const left = new Map(stored.map((pair, i) => [i, pair]));
  const byName = incoming.map((row) => {
    const hit = [...left].find(([, pair]) => pairKey(pair) === pairKey(row));
    if (hit) left.delete(hit[0]);
    return hit?.[1];
  });
  return incoming.map((row, i) => {
    const match =
      byName[i] ??
      (incoming.length === stored.length ? left.get(i) : undefined);
    const pick = (pair: FleetPair, results: boolean) =>
      Object.entries(pair).filter(
        ([key]) => PAIR_RESULT_KEYS.includes(key) === results,
      );
    return Object.fromEntries([
      ...pick(row, false),
      ...(match ? pick(match, true) : []),
    ]) as FleetPair;
  });
};

/** Perubahan Sales pada order yang dikembalikan: semua data kecuali layanan dan hasil Operasional */
export const salesRevisionChanges = (
  order: { service: string; data: unknown },
  changes: Record<string, unknown>,
): Record<string, unknown> => {
  if ('service' in changes && norm(changes.service) !== norm(order.service)) {
    throw validationException([
      {
        field: 'service',
        message:
          'Layanan tidak bisa diubah saat revisi karena dokumen wajib dan perhitungannya berbeda. Batalkan order ini lewat Operasional lalu buat order baru.',
      },
    ]);
  }
  const allowed = Object.fromEntries(
    Object.entries(changes).filter(([key]) => !OPS_RESULT_KEYS.includes(key)),
  );
  if (!Array.isArray(allowed.fleetPairs)) {
    return allowed;
  }
  const stored = orderFleetPairs(dataOf(order));
  const fleetPairs = mergeFleetPairs(stored, allowed.fleetPairs as FleetPair[]);
  // Final DSR order = jumlah semua pasangan. Order lama yang hanya punya total: totalnya tetap.
  if (!stored.some((p) => isFilled(p.finalDsr)) || fleetPairs.length === 0) {
    return { ...allowed, fleetPairs };
  }
  const filled = fleetPairs.map((p) => p.finalDsr).filter(isFilled);
  const total = filled.reduce((sum, n) => sum + n, 0);
  return {
    ...allowed,
    fleetPairs,
    finalDsr: filled.length > 0 ? Math.round(total * 1000) / 1000 : null,
  };
};

/**
 * Yang masih harus dilengkapi Operasional setelah Sales merevisi (mis. armada baru tanpa Final DSR,
 * atau COO yang baru dicentang). Kosong = order bisa langsung kembali ke Finance.
 */
export const missingOpsResults = (
  service: string,
  data: Record<string, unknown>,
): string[] => {
  const missing = missingRequiredDocs(service, data);
  const kind = serviceKind(service);
  if (kind === 'rkbm') {
    return missing; // Final DSR opsional untuk RKBM
  }
  const pairs =
    kind === 'customs' && data.customsTransportMode !== 'Vessel'
      ? orderFleetPairs(data)
      : [];
  const empty = pairs.filter((p) => !isFilled(p.finalDsr));
  if (empty.length > 0 && empty.length < pairs.length) {
    const names = empty.map((p) =>
      [p.tugBoat, p.barge].filter(Boolean).join(' / '),
    );
    return [...missing, `Final DSR ${names.join(', ')}`];
  }
  return isFilled(data.finalDsr) ? missing : [...missing, 'Final DSR'];
};
