import { ConflictException } from '@nestjs/common';
import { validationException } from '../common/validation.js';
import {
  mergePositionHistory,
  type PositionHistoryEntry,
} from './order-workflow.js';

/**
 * Satu pasangan Tug Boat + Tongkang (RKBM / Kepabeanan mode Tongkang), disimpan di `data.fleetPairs`.
 * Sales mengisi barge, tugBoat, dan estimasi `tonnage`. Operasional menambah realisasi per pasangan:
 * `finalDsr` + dokumen DSR saat Selesai Muat/Bongkar, dan posisi beserta riwayatnya dari Dashboard / Tracking Lokasi.
 * Setiap pasangan membawa muatannya sendiri (Monrep RKBM: satu baris per tongkang), sedangkan
 * order tetap satu: satu SK, selesai sekaligus, `finalDsr` order = jumlah semua pasangan.
 */
export interface FleetPair {
  barge: string;
  tugBoat: string;
  /** Estimasi tonase dari Sales (MT) */
  tonnage?: number;
  /** Realisasi muatan pasangan ini (MT) */
  finalDsr?: number;
  /** Dokumen Draft Survey Report (DSR) pasangan ini, diunggah saat Selesai Muat/Bongkar (opsional) */
  finalDsrDocName?: string;
  finalDsrDocUrl?: string;
  position?: string;
  positionUpdatedAt?: string;
  positionHistory?: PositionHistoryEntry[];
  [key: string]: unknown;
}

/** Identitas baris yang dikirim klien untuk dicocokkan dengan pasangan tersimpan */
export interface FleetRowRef {
  barge: string;
  tugBoat: string;
}

/** Dokumen DSR satu pasangan. Tidak dikirim = dokumen tersimpan dipertahankan; "" = dihapus */
export interface FleetDsrDocInput extends FleetRowRef {
  finalDsrDocUrl?: string;
  finalDsrDocName?: string;
}

export interface FleetFinalDsrInput extends FleetDsrDocInput {
  /** Kosong (undefined/null) hanya boleh bila `optional` (RKBM) */
  finalDsr?: number | null;
}

export interface FleetPositionInput extends FleetRowRef {
  position?: string;
  positionUpdatedAt?: string;
}

const norm = (v: unknown) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '';

const textOf = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** Pembulatan ke 3 desimal (MT) agar penjumlahan desimal tidak menghasilkan 0,30000000000000004 */
const roundMt = (n: number) => Math.round(n * 1000) / 1000;

/** Pasangan armada tersimpan di data order (baris tanpa tongkang & tug boat diabaikan) */
export const storedFleetPairs = (data: Record<string, unknown>): FleetPair[] =>
  Array.isArray(data.fleetPairs)
    ? data.fleetPairs.filter(
        (p): p is FleetPair =>
          typeof p === 'object' &&
          p !== null &&
          Boolean(
            norm((p as FleetPair).barge) || norm((p as FleetPair).tugBoat),
          ),
      )
    : [];

const listOf = (v: unknown) =>
  typeof v === 'string' && v.trim() && v.trim() !== '-'
    ? v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/**
 * Pasangan armada dari teks lama `bargeNomination` / `tugBoat` (order sebelum ada `fleetPairs`).
 * Sama dengan frontend (`parseFleetPairs` + `resolveOrderFleetPairs`):
 * - "TB 1 / BG 1, TB 2 / BG 2" -> satu pasangan per segmen (segmen tanpa " / " = tongkang saja),
 * - selain itu daftar tongkang & tug boat dipasangkan sesuai urutan.
 */
export const legacyFleetPairs = (
  data: Record<string, unknown>,
): FleetPair[] => {
  const barges = listOf(data.bargeNomination);
  const pairs = barges.some((seg) => seg.includes(' / '))
    ? barges.map((seg) => {
        if (!seg.includes(' / ')) {
          return { tugBoat: '', barge: seg };
        }
        const [tugBoat = '', barge = ''] = seg
          .split(' / ')
          .map((s) => s.trim());
        return { tugBoat, barge };
      })
    : (() => {
        const tugs = listOf(data.tugBoat);
        return Array.from(
          { length: Math.max(barges.length, tugs.length) },
          (_, i) => ({ barge: barges[i] ?? '', tugBoat: tugs[i] ?? '' }),
        );
      })();
  return pairs.filter((p) => p.barge || p.tugBoat);
};

/**
 * Pasangan armada order: `fleetPairs` tersimpan, atau turunan teks lama bila belum ada. Dipakai saat
 * klien mengirim rincian per pasangan (frontend menurunkan baris yang sama untuk order lama).
 */
export const orderFleetPairs = (data: Record<string, unknown>): FleetPair[] => {
  const stored = storedFleetPairs(data);
  return stored.length > 0 ? stored : legacyFleetPairs(data);
};

/**
 * Daftar armada dikunci setelah order dikirim Sales, jadi baris kiriman harus sama jumlah,
 * urutan, dan isinya dengan yang tersimpan. Beda = layar pengguna sudah usang.
 */
const assertSameFleet = (
  stored: FleetPair[],
  rows: FleetRowRef[],
  orderNo: string,
) => {
  const same =
    rows.length === stored.length &&
    rows.every(
      (row, i) =>
        norm(row.barge) === norm(stored[i].barge) &&
        norm(row.tugBoat) === norm(stored[i].tugBoat),
    );
  if (!same) {
    throw new ConflictException(
      `Daftar armada order ${orderNo} di layar tidak sama dengan data tersimpan (${stored.length} pasangan). Muat ulang halaman lalu isi kembali.`,
    );
  }
};

/** Terapkan dokumen DSR kiriman klien ke satu pasangan */
const withDsrDoc = (pair: FleetPair, row: FleetDsrDocInput): FleetPair => {
  if (row.finalDsrDocUrl === undefined) {
    return pair;
  }
  const url = row.finalDsrDocUrl.trim();
  if (!url) {
    const { finalDsrDocUrl: _url, finalDsrDocName: _name, ...rest } = pair;
    return rest;
  }
  return {
    ...pair,
    finalDsrDocUrl: url,
    finalDsrDocName: textOf(row.finalDsrDocName) ?? url.split('/').pop(),
  };
};

const isFilled = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/**
 * Selesai Muat/Bongkar dengan Final DSR per pasangan. Total order dihitung server dari baris.
 * Order lama tanpa `fleetPairs` tersimpan: baris kiriman menjadi daftar pasangannya.
 *
 * `optional` (RKBM): Final DSR boleh dikosongkan per pasangan. Pasangan kosong tidak punya
 * `finalDsr`; bila semua kosong, total order `undefined` (PNBP & tagihan memakai estimasi tonase).
 */
export const applyFleetFinalDsr = (
  stored: FleetPair[],
  rows: FleetFinalDsrInput[],
  orderNo: string,
  { optional = false }: { optional?: boolean } = {},
): { fleetPairs: FleetPair[]; finalDsr: number | undefined } => {
  if (stored.length > 0) {
    assertSameFleet(stored, rows, orderNo);
  }
  if (!optional && rows.some((r) => !isFilled(r.finalDsr))) {
    throw validationException([
      {
        field: 'fleetPairs',
        message: 'Final DSR tiap armada wajib diisi.',
      },
    ]);
  }
  const base: FleetPair[] =
    stored.length > 0
      ? stored
      : rows.map((r) => ({ barge: r.barge.trim(), tugBoat: r.tugBoat.trim() }));
  const fleetPairs = base.map((pair, i) => {
    const value = rows[i].finalDsr;
    const { finalDsr: _old, ...rest } = pair;
    return withDsrDoc(
      isFilled(value) ? { ...rest, finalDsr: roundMt(value) } : rest,
      rows[i],
    );
  });
  const filled = fleetPairs.filter((p) => isFilled(p.finalDsr));
  if (optional && filled.length === 0) {
    return { fleetPairs, finalDsr: undefined };
  }
  const finalDsr = roundMt(
    filled.reduce((sum, p) => sum + (p.finalDsr ?? 0), 0),
  );
  if (!optional && finalDsr <= 0) {
    throw validationException([
      {
        field: 'fleetPairs',
        message: 'Total Final DSR semua armada harus lebih dari 0 MT.',
      },
    ]);
  }
  return { fleetPairs, finalDsr };
};

/**
 * Lengkapi dokumen DSR setelah Selesai Muat/Bongkar. Hanya dokumen yang berubah; angka Final DSR,
 * posisi, dan data lain pasangan tetap.
 */
export const applyFleetDsrDocs = (
  stored: FleetPair[],
  rows: FleetDsrDocInput[],
  orderNo: string,
): FleetPair[] => {
  if (stored.length === 0) {
    throw validationException([
      {
        field: 'fleetPairs',
        message: `Order ${orderNo} tidak memiliki daftar pasangan Tug Boat & Tongkang.`,
      },
    ]);
  }
  assertSameFleet(stored, rows, orderNo);
  return stored.map((pair, i) => withDsrDoc(pair, rows[i]));
};

/**
 * Selesai Muat/Bongkar dengan total saja (frontend lama). Satu pasangan: totalnya milik pasangan
 * itu. Beberapa pasangan: rincian tidak diketahui, angka per pasangan lama dibuang agar tidak
 * bertentangan dengan total. Mengembalikan `undefined` bila order tidak punya pasangan.
 */
export const applyTotalFinalDsr = (
  stored: FleetPair[],
  finalDsr: number,
): FleetPair[] | undefined => {
  if (stored.length === 0) {
    return undefined;
  }
  if (stored.length === 1) {
    return [{ ...stored[0], finalDsr }];
  }
  return stored.map(({ finalDsr: _unknown, ...pair }) => pair);
};

/**
 * Update posisi per pasangan (Dashboard / Tracking Lokasi). Baris dengan posisi kosong tidak diubah. Riwayat
 * disusun server per pasangan, dengan aturan yang sama seperti riwayat posisi order.
 */
export const applyFleetPositions = (
  stored: FleetPair[],
  rows: FleetPositionInput[],
  orderNo: string,
  context: { notes?: string; userName: string; now?: Date },
): FleetPair[] => {
  if (stored.length === 0) {
    throw validationException([
      {
        field: 'fleetPositions',
        message: `Order ${orderNo} tidak memiliki daftar pasangan Tug Boat & Tongkang.`,
      },
    ]);
  }
  assertSameFleet(stored, rows, orderNo);
  return stored.map((pair, i) => {
    const position = textOf(rows[i].position);
    const history = mergePositionHistory(
      pair,
      {
        position,
        positionUpdatedAt: rows[i].positionUpdatedAt,
        operationalNotes: context.notes,
      },
      context.userName,
      context.now,
    );
    if (!position || !history) {
      return pair;
    }
    return {
      ...pair,
      position,
      positionUpdatedAt: history.at(-1)?.timestamp,
      positionHistory: history,
    };
  });
};
