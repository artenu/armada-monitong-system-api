import { serviceKind, type ServiceKind } from '../orders/required-docs.js';

/**
 * Rekap pendapatan untuk halaman Analitik. Pendapatan = DPP invoice (subtotal - diskon): nilai jasa
 * sebelum PPN & PPh 23, tanpa PNBP reimbursement (uang titipan, bukan pendapatan perusahaan).
 *
 * - Ditagih (`billed`): invoice yang tidak dibatalkan, menurut tanggal invoice.
 * - Diterima (`collected`): invoice Lunas, menurut tanggal pembayaran.
 * - Belum lunas (`outstanding`): bagian dari `billed` yang invoicenya belum Lunas.
 */
export interface RevenueInvoice {
  orderNo: string;
  status: string;
  /** YYYY-MM-DD */
  invoiceDate: string;
  /** YYYY-MM-DD, hanya invoice Lunas */
  paymentDate?: string;
  /** DPP dalam rupiah */
  revenue: number;
  customer: string;
  service: string;
  location: string;
}

export interface RevenuePeriod {
  year: number;
  /** 1-12; kosong = setahun penuh */
  month?: number;
}

export interface RevenueTotals {
  billed: number;
  collected: number;
  outstanding: number;
  invoiceCount: number;
  orderCount: number;
}

export interface RevenueMonth {
  month: number;
  billed: number;
  collected: number;
  invoiceCount: number;
  previousYearBilled: number;
}

export interface RevenueGroup extends RevenueTotals {
  key: string;
  label: string;
  /** Persen dari total ditagih pada periode (0-100) */
  sharePct: number;
}

export interface RevenueAnalytics {
  year: number;
  month: number | null;
  currency: 'IDR';
  summary: RevenueTotals & {
    previousBilled: number;
    /** Pertumbuhan ditagih dibanding periode yang sama tahun lalu; null bila tahun lalu 0 */
    growthPct: number | null;
    averagePerInvoice: number;
  };
  monthly: RevenueMonth[];
  byCustomer: RevenueGroup[];
  byService: RevenueGroup[];
  byLocation: RevenueGroup[];
}

export const SERVICE_LABELS: Record<ServiceKind, string> = {
  pbm: 'Jasa PBM',
  rkbm: 'Pengurusan RKBM',
  customs: 'Kepabeanan & COO',
  fender: 'Fender & Mooring',
  other: 'Lainnya',
};

export const UNKNOWN_LOCATION = 'Lokasi belum diisi';

const PAID_STATUS = 'Lunas';
const CANCELLED_STATUS = 'Batal';

const money = (n: number) => Math.round(n * 100) / 100;
const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

const text = (v: unknown) =>
  typeof v === 'string' && v.trim() && v.trim() !== '-' ? v.trim() : '';

/** Lokasi kegiatan order; order lama tanpa lokasi kegiatan memakai POL */
export const orderLocation = (data: Record<string, unknown>): string =>
  text(data.kegiatanLokasi) || text(data.pol) || UNKNOWN_LOCATION;

const yearOf = (date: string) => Number(date.slice(0, 4));
const monthOf = (date: string) => Number(date.slice(5, 7));

const inPeriod = (date: string | undefined, { year, month }: RevenuePeriod) =>
  !!date &&
  yearOf(date) === year &&
  (month === undefined || monthOf(date) === month);

interface Bucket {
  key: string;
  label: string;
  billed: number;
  collected: number;
  outstanding: number;
  invoiceCount: number;
  orders: Set<string>;
}

const emptyBucket = (key: string, label: string): Bucket => ({
  key,
  label,
  billed: 0,
  collected: 0,
  outstanding: 0,
  invoiceCount: 0,
  orders: new Set(),
});

/** Jumlahkan invoice ke bucket: ditagih dari `billed`, diterima dari `paid` */
const fill = (
  bucket: Bucket,
  inv: RevenueInvoice,
  { billed, paid }: { billed: boolean; paid: boolean },
) => {
  if (billed) {
    bucket.billed += inv.revenue;
    bucket.invoiceCount += 1;
    bucket.orders.add(inv.orderNo);
    if (inv.status !== PAID_STATUS) bucket.outstanding += inv.revenue;
  }
  if (paid) bucket.collected += inv.revenue;
};

const totalsOf = (b: Bucket): RevenueTotals => ({
  billed: money(b.billed),
  collected: money(b.collected),
  outstanding: money(b.outstanding),
  invoiceCount: b.invoiceCount,
  orderCount: b.orders.size,
});

/** Kelompok sama tanpa beda huruf besar/kecil & spasi; label = penulisan pertama */
const groupKey = (label: string) =>
  label.replace(/\s+/g, ' ').trim().toLowerCase();

export const computeRevenueAnalytics = (
  invoices: readonly RevenueInvoice[],
  period: RevenuePeriod,
): RevenueAnalytics => {
  const active = invoices.filter((i) => i.status !== CANCELLED_STATUS);
  const previous: RevenuePeriod = { ...period, year: period.year - 1 };

  const total = emptyBucket('total', 'Total');
  let previousBilled = 0;
  const months = Array.from({ length: 12 }, (_, i) => ({
    ...emptyBucket(String(i + 1), ''),
    previousYearBilled: 0,
  }));
  const groups = {
    customer: new Map<string, Bucket>(),
    service: new Map<string, Bucket>(),
    location: new Map<string, Bucket>(),
  };
  const bucketIn = (map: Map<string, Bucket>, key: string, label: string) => {
    let bucket = map.get(key);
    if (!bucket) {
      bucket = emptyBucket(key, label);
      map.set(key, bucket);
    }
    return bucket;
  };

  for (const inv of active) {
    const paidDate = inv.status === PAID_STATUS ? inv.paymentDate : undefined;

    // Grafik bulanan selalu setahun penuh
    if (yearOf(inv.invoiceDate) === period.year) {
      fill(months[monthOf(inv.invoiceDate) - 1], inv, {
        billed: true,
        paid: false,
      });
    }
    if (yearOf(inv.invoiceDate) === period.year - 1) {
      months[monthOf(inv.invoiceDate) - 1].previousYearBilled += inv.revenue;
    }
    if (paidDate && yearOf(paidDate) === period.year) {
      months[monthOf(paidDate) - 1].collected += inv.revenue;
    }

    if (inPeriod(inv.invoiceDate, previous)) previousBilled += inv.revenue;

    const flags = {
      billed: inPeriod(inv.invoiceDate, period),
      paid: inPeriod(paidDate, period),
    };
    if (!flags.billed && !flags.paid) continue;
    fill(total, inv, flags);

    const kind = serviceKind(inv.service);
    const customer = inv.customer.trim() || 'Tanpa nama customer';
    fill(bucketIn(groups.customer, groupKey(customer), customer), inv, flags);
    fill(bucketIn(groups.service, kind, SERVICE_LABELS[kind]), inv, flags);
    fill(
      bucketIn(groups.location, groupKey(inv.location), inv.location),
      inv,
      flags,
    );
  }

  const ranked = (map: Map<string, Bucket>): RevenueGroup[] =>
    [...map.values()]
      .map((b) => ({
        key: b.key,
        label: b.label,
        ...totalsOf(b),
        sharePct: pct(b.billed, total.billed),
      }))
      .sort(
        (a, b) =>
          b.billed - a.billed ||
          b.collected - a.collected ||
          a.label.localeCompare(b.label, 'id'),
      );

  const totals = totalsOf(total);
  return {
    year: period.year,
    month: period.month ?? null,
    currency: 'IDR',
    summary: {
      ...totals,
      previousBilled: money(previousBilled),
      growthPct:
        previousBilled > 0
          ? Math.round(
              ((total.billed - previousBilled) / previousBilled) * 1000,
            ) / 10
          : null,
      averagePerInvoice:
        totals.invoiceCount > 0 ? money(total.billed / totals.invoiceCount) : 0,
    },
    monthly: months.map((m, i) => ({
      month: i + 1,
      billed: money(m.billed),
      collected: money(m.collected),
      invoiceCount: m.invoiceCount,
      previousYearBilled: money(m.previousYearBilled),
    })),
    byCustomer: ranked(groups.customer),
    byService: ranked(groups.service),
    byLocation: ranked(groups.location),
  };
};
