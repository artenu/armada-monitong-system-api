import { Prisma } from '../generated/prisma/client.js';
import { serviceKind } from './required-docs.js';

/**
 * Invoice gabungan (keputusan Finance 17 Des 2026): beberapa order RKBM dengan customer yang
 * sama, mother vessel yang sama, dan Tanggal Pekerjaan yang sama (tambahan 18 Des) boleh ditagih
 * dalam satu invoice. Jenis RKBM-nya juga harus sama (Muat dengan Muat, Bongkar dengan Bongkar).
 * Hanya RKBM (revisi 17 Des: Kepabeanan tidak ikut). Finance memilih sendiri order yang
 * digabung. PPh 23 tidak dihitung; PNBP ikut dijumlahkan.
 */
const D = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/** Layanan yang boleh digabung */
export const COMBINABLE_KINDS = ['rkbm'] as const;

/** Status order yang boleh masuk invoice gabungan */
export const COMBINABLE_STATUS = 'Siap Ditagihkan';

export interface CombinableOrder {
  orderNo: string;
  customer: string;
  service: string;
  vessel: string | null | undefined;
  rkbmType?: unknown;
  /** Tanggal Pekerjaan (data.startDate, YYYY-MM-DD) */
  startDate?: unknown;
}

const norm = (v: unknown) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toUpperCase() : '';

/**
 * Nama Mother Vessel yang dibandingkan: huruf besar, titik & spasi berlebih diabaikan, awalan "MV"
 * dibuang ("MV. HABCO SIRIUS" = "MV HABCO SIRIUS" = "Habco Sirius"). '' bila kosong / "-".
 */
export const vesselKey = (v: unknown): string => {
  if (typeof v !== 'string') return '';
  const s = v.toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || /^-+$/.test(s)) return '';
  return s.replace(/^M ?V /, '').trim();
};

/** Tanggal Pekerjaan sebagai YYYY-MM-DD; '' bila kosong / tidak valid */
export const workDateKey = (v: unknown): string => {
  if (typeof v !== 'string') return '';
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m ? m[1] : '';
};

/** Kunci kelompok gabungan; null bila order ini tidak bisa digabung (alasan di `reason`) */
export const combineKey = (
  order: CombinableOrder,
): { key: string; reason?: undefined } | { key: null; reason: string } => {
  const kind = serviceKind(order.service);
  if (!(COMBINABLE_KINDS as readonly string[]).includes(kind)) {
    return {
      key: null,
      reason: `${order.orderNo}: hanya order RKBM yang bisa digabung.`,
    };
  }
  const vessel = vesselKey(order.vessel);
  if (!vessel) {
    return {
      key: null,
      reason: `${order.orderNo}: belum ada Mother Vessel, jadi tidak bisa digabung.`,
    };
  }
  const workDate = workDateKey(order.startDate);
  if (!workDate) {
    return {
      key: null,
      reason: `${order.orderNo}: belum ada Tanggal Pekerjaan, jadi tidak bisa digabung.`,
    };
  }
  return {
    key: [
      kind,
      norm(order.customer),
      vessel,
      norm(order.rkbmType),
      workDate,
    ].join('|'),
  };
};

/** Pesan pertama yang menjelaskan kenapa order-order ini tidak bisa digabung; null bila boleh */
export const combineError = (
  orders: readonly CombinableOrder[],
): string | null => {
  if (orders.length < 2) {
    return 'Pilih minimal 2 order untuk invoice gabungan.';
  }
  const seen = new Set<string>();
  for (const o of orders) {
    if (seen.has(o.orderNo)) return `${o.orderNo} dipilih lebih dari sekali.`;
    seen.add(o.orderNo);
  }
  const keys = orders.map(combineKey);
  const invalid = keys.find((k) => k.key === null);
  if (invalid?.reason) return invalid.reason;
  const [first] = orders;
  const differ = (pick: (o: CombinableOrder) => unknown) =>
    orders.find((o) => pick(o) !== pick(first));
  const checks: [(o: CombinableOrder) => unknown, string][] = [
    [(o) => norm(o.customer), 'customernya'],
    [(o) => vesselKey(o.vessel), 'Mother Vessel-nya'],
    [(o) => norm(o.rkbmType), 'jenis RKBM-nya'],
    [(o) => workDateKey(o.startDate), 'Tanggal Pekerjaan-nya'],
  ];
  for (const [pick, what] of checks) {
    const other = differ(pick);
    if (other) {
      return `${other.orderNo} tidak bisa digabung dengan ${first.orderNo} karena ${what} berbeda. Invoice gabungan hanya untuk customer, Mother Vessel, jenis RKBM, dan Tanggal Pekerjaan yang sama.`;
    }
  }
  return null;
};

export interface OrderShareInput {
  jasaAmount: Decimal;
  pnbpAmount: Decimal;
}

export interface OrderShare {
  jasaAmount: Decimal;
  ppnAmount: Decimal;
  pnbpAmount: Decimal;
  grandTotal: Decimal;
}

/**
 * Bagi PPN invoice ke tiap order sebanding nilai jasanya (dibulatkan ke bawah), sisa pembulatan
 * masuk ke order terakhir. Jumlah semua bagian selalu sama dengan PPN invoice.
 */
export const splitShares = (
  parts: readonly OrderShareInput[],
  ppnTotal: Decimal,
): OrderShare[] => {
  const jasaTotal = parts.reduce((s, p) => s.add(p.jasaAmount), new D(0));
  let given = new D(0);
  return parts.map((p, i) => {
    const ppnAmount =
      i === parts.length - 1
        ? ppnTotal.sub(given)
        : jasaTotal.isZero()
          ? new D(0)
          : ppnTotal
              .mul(p.jasaAmount)
              .div(jasaTotal)
              .toDecimalPlaces(0, D.ROUND_DOWN);
    given = given.add(ppnAmount);
    return {
      jasaAmount: p.jasaAmount,
      ppnAmount,
      pnbpAmount: p.pnbpAmount,
      grandTotal: p.jasaAmount.add(ppnAmount).add(p.pnbpAmount),
    };
  });
};

/** Deskripsi baris invoice per order, mis. "Jasa Pengurusan RKBM Muat TB A / BG B (JOB-2026-010)" */
export const lineDescription = (
  order: CombinableOrder & { data: Record<string, unknown> },
): string => {
  const pairs = Array.isArray(order.data.fleetPairs)
    ? (order.data.fleetPairs as Record<string, unknown>[])
        .map((p) =>
          [p.tugBoat, p.barge]
            .filter((v) => typeof v === 'string' && v.trim())
            .join(' / '),
        )
        .filter(Boolean)
    : [];
  const fleet =
    pairs.join(', ') ||
    [order.data.tugBoat, order.data.bargeNomination]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' / ');
  const head =
    `Jasa Pengurusan RKBM ${typeof order.rkbmType === 'string' ? order.rkbmType : ''}`.trim();
  return `${head}${fleet ? ` ${fleet}` : ''} (${order.orderNo})`;
};
