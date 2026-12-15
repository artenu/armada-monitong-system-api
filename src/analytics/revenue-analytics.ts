import { serviceKind, type ServiceKind } from '../orders/required-docs.js';

/**
 * Rekap halaman Analitik, berbasis JOB OPERASIONAL (keputusan user 15 Des 2026): job masuk begitu
 * selesai di Operasional, di bulan Tanggal Selesai Aktual, tanpa menunggu invoice.
 *
 * Nilai = "Rincian Tagihan Jasa" job: tanpa PPN, PPh 23, dan PNBP.
 * - `billed`: total nilai jasa job selesai (nama field dipertahankan untuk frontend lama).
 * - `collected`: bagian `billed` yang invoicenya sudah Lunas.
 * - `outstanding`: sisanya, termasuk job yang belum ditagih.
 */
export interface RevenueJob {
  orderNo: string;
  /** Tanggal Selesai Aktual, YYYY-MM-DD */
  completedDate: string;
  /** Nilai jasa dalam rupiah */
  revenue: number;
  /** Bagian `revenue` yang invoicenya sudah Lunas */
  collected: number;
  /** Jumlah invoice aktif; 0 = belum ditagih */
  invoiceCount: number;
  /** False bila belum ditagih dan tarif kontrak atau kurs USD belum ada */
  priced: boolean;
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
  orderCount: number;
  previousYearBilled: number;
}

export interface RevenueGroup extends RevenueTotals {
  key: string;
  label: string;
  /** Persen dari total nilai jasa pada periode (0-100) */
  sharePct: number;
}

export interface RevenueAnalytics {
  year: number;
  month: number | null;
  currency: 'IDR';
  summary: RevenueTotals & {
    previousBilled: number;
    /** Pertumbuhan nilai jasa dibanding periode yang sama tahun lalu; null bila tahun lalu 0 */
    growthPct: number | null;
    /** Job selesai yang belum punya invoice */
    uninvoicedOrderCount: number;
    /** Job yang nilainya belum bisa dihitung (tarif kontrak / kurs USD belum ada) */
    unpricedOrderCount: number;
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

const inPeriod = (date: string, { year, month }: RevenuePeriod) =>
  yearOf(date) === year && (month === undefined || monthOf(date) === month);

interface Bucket {
  key: string;
  label: string;
  billed: number;
  collected: number;
  invoiceCount: number;
  orderCount: number;
}

const emptyBucket = (key: string, label: string): Bucket => ({
  key,
  label,
  billed: 0,
  collected: 0,
  invoiceCount: 0,
  orderCount: 0,
});

const fill = (bucket: Bucket, job: RevenueJob) => {
  bucket.billed += job.revenue;
  bucket.collected += job.collected;
  bucket.invoiceCount += job.invoiceCount;
  bucket.orderCount += 1;
};

const totalsOf = (b: Bucket): RevenueTotals => ({
  billed: money(b.billed),
  collected: money(b.collected),
  outstanding: money(b.billed - b.collected),
  invoiceCount: b.invoiceCount,
  orderCount: b.orderCount,
});

/** Kelompok sama tanpa beda huruf besar/kecil & spasi; label = penulisan pertama */
const groupKey = (label: string) =>
  label.replace(/\s+/g, ' ').trim().toLowerCase();

export const computeRevenueAnalytics = (
  jobs: readonly RevenueJob[],
  period: RevenuePeriod,
): RevenueAnalytics => {
  const previous: RevenuePeriod = { ...period, year: period.year - 1 };

  const total = emptyBucket('total', 'Total');
  let previousBilled = 0;
  let uninvoicedOrderCount = 0;
  let unpricedOrderCount = 0;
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

  for (const job of jobs) {
    const year = yearOf(job.completedDate);
    const month = months[monthOf(job.completedDate) - 1];

    // Grafik bulanan selalu setahun penuh
    if (year === period.year) fill(month, job);
    if (year === previous.year) month.previousYearBilled += job.revenue;
    if (inPeriod(job.completedDate, previous)) previousBilled += job.revenue;
    if (!inPeriod(job.completedDate, period)) continue;

    fill(total, job);
    if (job.invoiceCount === 0) uninvoicedOrderCount += 1;
    if (!job.priced) unpricedOrderCount += 1;

    const kind = serviceKind(job.service);
    const customer = job.customer.trim() || 'Tanpa nama customer';
    fill(bucketIn(groups.customer, groupKey(customer), customer), job);
    fill(bucketIn(groups.service, kind, SERVICE_LABELS[kind]), job);
    fill(bucketIn(groups.location, groupKey(job.location), job.location), job);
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
          b.orderCount - a.orderCount ||
          a.label.localeCompare(b.label, 'id'),
      );

  return {
    year: period.year,
    month: period.month ?? null,
    currency: 'IDR',
    summary: {
      ...totalsOf(total),
      previousBilled: money(previousBilled),
      growthPct:
        previousBilled > 0
          ? Math.round(
              ((total.billed - previousBilled) / previousBilled) * 1000,
            ) / 10
          : null,
      uninvoicedOrderCount,
      unpricedOrderCount,
    },
    monthly: months.map((m, i) => ({
      month: i + 1,
      billed: money(m.billed),
      collected: money(m.collected),
      invoiceCount: m.invoiceCount,
      orderCount: m.orderCount,
      previousYearBilled: money(m.previousYearBilled),
    })),
    byCustomer: ranked(groups.customer),
    byService: ranked(groups.service),
    byLocation: ranked(groups.location),
  };
};
