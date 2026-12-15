import { describe, expect, it } from 'vitest';
import {
  computeRevenueAnalytics,
  orderLocation,
  type RevenueJob,
  UNKNOWN_LOCATION,
} from './revenue-analytics.js';

const PBM = 'LAYANAN PBM';
const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';

const job = (over: Partial<RevenueJob>): RevenueJob => ({
  orderNo: 'JOB-2026-001',
  completedDate: '2026-03-10',
  revenue: 1_000_000,
  collected: 0,
  invoiceCount: 1,
  priced: true,
  customer: 'PT A',
  service: PBM,
  location: 'Jetty CEP',
  ...over,
});

describe('computeRevenueAnalytics', () => {
  it('menjumlahkan nilai jasa per bulan selesai, termasuk job yang belum ditagih', () => {
    const r = computeRevenueAnalytics(
      [
        job({ collected: 1_000_000 }),
        job({ completedDate: '2026-03-20', revenue: 500_000, invoiceCount: 0 }),
        job({
          completedDate: '2026-05-01',
          revenue: 0,
          invoiceCount: 0,
          priced: false,
        }),
      ],
      { year: 2026 },
    );
    expect(r.summary).toMatchObject({
      billed: 1_500_000,
      collected: 1_000_000,
      outstanding: 500_000,
      invoiceCount: 1,
      orderCount: 3,
      uninvoicedOrderCount: 2,
      unpricedOrderCount: 1,
    });
    expect(r.monthly).toHaveLength(12);
    expect(r.monthly[2]).toMatchObject({
      month: 3,
      billed: 1_500_000,
      collected: 1_000_000,
      orderCount: 2,
    });
    expect(r.monthly[4]).toMatchObject({ billed: 0, orderCount: 1 });
  });

  it('filter bulan: kartu & peringkat hanya bulan itu, grafik tetap setahun', () => {
    const r = computeRevenueAnalytics(
      [
        job({}),
        job({
          completedDate: '2026-07-10',
          customer: 'PT B',
          revenue: 3_000_000,
        }),
      ],
      { year: 2026, month: 7 },
    );
    expect(r.month).toBe(7);
    expect(r.summary.billed).toBe(3_000_000);
    expect(r.byCustomer.map((c) => c.label)).toEqual(['PT B']);
    expect(r.monthly[2].billed).toBe(1_000_000);
  });

  it('membandingkan dengan periode yang sama tahun lalu', () => {
    const r = computeRevenueAnalytics(
      [
        job({ completedDate: '2025-03-01', revenue: 800_000 }),
        job({ completedDate: '2025-08-01', revenue: 5_000_000 }),
        job({ completedDate: '2026-03-01' }),
      ],
      { year: 2026, month: 3 },
    );
    expect(r.summary.previousBilled).toBe(800_000);
    expect(r.summary.growthPct).toBe(25);
    expect(r.monthly[2].previousYearBilled).toBe(800_000);
    expect(r.monthly[7].previousYearBilled).toBe(5_000_000);
    expect(
      computeRevenueAnalytics([job({})], { year: 2026 }).summary.growthPct,
    ).toBeNull();
  });

  it('mengelompokkan per customer, layanan, dan lokasi, urut dari terbesar', () => {
    const r = computeRevenueAnalytics(
      [
        job({}),
        job({ customer: 'pt  a', revenue: 500_000, location: 'jetty cep' }),
        job({
          customer: 'PT B',
          service: RKBM,
          revenue: 4_500_000,
          location: 'Muara Berau',
        }),
      ],
      { year: 2026 },
    );
    expect(r.byCustomer.map((g) => [g.label, g.billed, g.sharePct])).toEqual([
      ['PT B', 4_500_000, 75],
      ['PT A', 1_500_000, 25],
    ]);
    expect(r.byService.map((g) => [g.key, g.label])).toEqual([
      ['rkbm', 'Pengurusan RKBM'],
      ['pbm', 'Jasa PBM'],
    ]);
    expect(r.byLocation.map((g) => [g.label, g.billed])).toEqual([
      ['Muara Berau', 4_500_000],
      ['Jetty CEP', 1_500_000],
    ]);
  });

  it('tanpa data: angka nol, bukan error', () => {
    const r = computeRevenueAnalytics([], { year: 2026 });
    expect(r.summary).toMatchObject({
      billed: 0,
      orderCount: 0,
      growthPct: null,
    });
    expect(r.byCustomer).toEqual([]);
  });
});

describe('orderLocation', () => {
  it('memakai lokasi kegiatan, lalu POL', () => {
    expect(
      orderLocation({ kegiatanLokasi: ' Jetty ADP ', pol: 'Muara Jawa' }),
    ).toBe('Jetty ADP');
    expect(orderLocation({ kegiatanLokasi: '', pol: 'Muara Jawa' })).toBe(
      'Muara Jawa',
    );
    expect(orderLocation({ pol: '-' })).toBe(UNKNOWN_LOCATION);
  });
});
