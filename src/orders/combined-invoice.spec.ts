import { Prisma } from '../generated/prisma/client.js';
import {
  combineError,
  combineKey,
  lineDescription,
  splitShares,
  vesselKey,
  workDateKey,
} from './combined-invoice.js';
import { calculateInvoice } from './invoice-math.js';

const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';
const CUSTOMS = 'JASA PENGAWASAN KEPABEANAN & COO';
const D = (v: number) => new Prisma.Decimal(v);

const rkbm = (orderNo: string, over: Record<string, unknown> = {}) => ({
  orderNo,
  customer: 'PT AMP',
  service: RKBM,
  vessel: 'MV. HABCO SIRIUS',
  rkbmType: 'Muat',
  startDate: '2026-12-07',
  ...over,
});

describe('combineError', () => {
  it('menerima RKBM dengan customer, kapal, dan jenis RKBM sama (beda huruf/spasi diabaikan)', () => {
    expect(
      combineError([
        rkbm('JOB-1'),
        rkbm('JOB-2', { customer: ' pt amp ', vessel: 'mv.  habco sirius' }),
      ]),
    ).toBeNull();
  });

  it('menolak Kepabeanan (hanya RKBM yang bisa digabung)', () => {
    const customs = (orderNo: string) =>
      rkbm(orderNo, { service: CUSTOMS, rkbmType: undefined });
    expect(combineError([customs('JOB-1'), customs('JOB-2')])).toMatch(
      /JOB-1: hanya order RKBM yang bisa digabung/,
    );
    expect(combineError([rkbm('JOB-1'), customs('JOB-2')])).toMatch(
      /JOB-2: hanya order RKBM/,
    );
  });

  it('menolak kurang dari 2 order atau order dobel', () => {
    expect(combineError([rkbm('JOB-1')])).toMatch(/minimal 2/);
    expect(combineError([rkbm('JOB-1'), rkbm('JOB-1')])).toMatch(
      /lebih dari sekali/,
    );
  });

  it.each([
    ['customer', { customer: 'PT CEP' }, /customernya berbeda/],
    ['kapal', { vessel: 'MV. LAIN' }, /Mother Vessel-nya berbeda/],
    ['jenis RKBM', { rkbmType: 'Bongkar' }, /jenis RKBM-nya berbeda/],
    [
      'Tanggal Pekerjaan',
      { startDate: '2026-12-08' },
      /Tanggal Pekerjaan-nya berbeda/,
    ],
  ])('menolak %s yang berbeda', (_, over, message) => {
    expect(combineError([rkbm('JOB-1'), rkbm('JOB-2', over)])).toMatch(message);
  });

  it('menolak PBM / Fender dan order tanpa Mother Vessel', () => {
    expect(
      combineError([
        rkbm('JOB-1', { service: 'LAYANAN PBM' }),
        rkbm('JOB-2', { service: 'LAYANAN PBM' }),
      ]),
    ).toMatch(/hanya order RKBM yang bisa digabung/);
    expect(
      combineError([rkbm('JOB-1'), rkbm('JOB-2', { vessel: '' })]),
    ).toMatch(/JOB-2: belum ada Mother Vessel/);
    expect(combineKey(rkbm('JOB-3', { vessel: '-' })).key).toBeNull();
  });
});

describe('splitShares', () => {
  it('contoh invoice Finance: 5 x 1.875.000, PPN 1.031.250 dibagi rata, total sama', () => {
    const totals = calculateInvoice({
      items: Array.from({ length: 5 }, (_, i) => ({
        description: `Order ${i + 1}`,
        qty: 7500,
        unitPrice: 250,
      })),
    });
    expect(totals.subtotal.toNumber()).toBe(9_375_000);
    expect(totals.ppnAmount.toNumber()).toBe(1_031_250);
    expect(totals.grandTotal.toNumber()).toBe(10_406_250);
    const shares = splitShares(
      totals.lines.map((l) => ({ jasaAmount: l.amount, pnbpAmount: D(0) })),
      totals.ppnAmount,
    );
    expect(shares.map((s) => s.ppnAmount.toNumber())).toEqual(
      Array(5).fill(206_250),
    );
    expect(shares.every((s) => s.grandTotal.toNumber() === 2_081_250)).toBe(
      true,
    );
  });

  it('sisa pembulatan PPN masuk ke order terakhir; PNBP per order ikut', () => {
    const shares = splitShares(
      [
        { jasaAmount: D(100), pnbpAmount: D(50) },
        { jasaAmount: D(100), pnbpAmount: D(0) },
        { jasaAmount: D(100), pnbpAmount: D(7) },
      ],
      D(33),
    );
    expect(shares.map((s) => s.ppnAmount.toNumber())).toEqual([11, 11, 11]);
    const odd = splitShares(
      [
        { jasaAmount: D(1), pnbpAmount: D(0) },
        { jasaAmount: D(2), pnbpAmount: D(0) },
      ],
      D(1),
    );
    expect(odd.map((s) => s.ppnAmount.toNumber())).toEqual([0, 1]);
    expect(shares[0].grandTotal.toNumber()).toBe(161);
    expect(shares[2].grandTotal.toNumber()).toBe(118);
  });
});

describe('lineDescription', () => {
  it('memuat jenis RKBM, pasangan TB/BG, dan nomor JOB', () => {
    expect(
      lineDescription({
        ...rkbm('JOB-2026-010'),
        data: {
          fleetPairs: [
            { tugBoat: 'TB. SVS STAR 3', barge: 'BG. SVS 302' },
            { tugBoat: 'TB. YUDA 03', barge: 'BG. YS 08' },
          ],
        },
      }),
    ).toBe(
      'Jasa Pengurusan RKBM Muat TB. SVS STAR 3 / BG. SVS 302, TB. YUDA 03 / BG. YS 08 (JOB-2026-010)',
    );
    expect(
      lineDescription({
        ...rkbm('JOB-2026-011', { rkbmType: 'Bongkar' }),
        data: { tugBoat: 'TB. A', bargeNomination: 'BG. B' },
      }),
    ).toBe('Jasa Pengurusan RKBM Bongkar TB. A / BG. B (JOB-2026-011)');
  });
});

describe('vesselKey', () => {
  it('mengabaikan titik, spasi berlebih, huruf besar/kecil, dan awalan MV', () => {
    for (const v of [
      'MV. HABCO SIRIUS',
      'MV HABCO SIRIUS',
      'm.v. Habco  Sirius',
      'Habco Sirius',
    ]) {
      expect(vesselKey(v)).toBe('HABCO SIRIUS');
    }
  });

  it('kosong untuk nilai kosong, "-", atau bukan teks', () => {
    for (const v of ['', '  ', '-', '--', null, undefined, 5]) {
      expect(vesselKey(v)).toBe('');
    }
  });

  it('tidak membuang "MV" yang bagian dari nama', () => {
    expect(vesselKey('MVP STAR')).toBe('MVP STAR');
  });

  it('order dengan penulisan kapal berbeda tetap bisa digabung', () => {
    expect(
      combineError([
        rkbm('JOB-1', { vessel: 'MV. HABCO SIRIUS' }),
        rkbm('JOB-2', { vessel: 'MV HABCO SIRIUS' }),
      ]),
    ).toBeNull();
  });
});

describe('workDateKey', () => {
  it('mengambil YYYY-MM-DD; kosong bila tidak ada / tidak valid', () => {
    expect(workDateKey('2026-12-07')).toBe('2026-12-07');
    expect(workDateKey('2026-12-07T08:00:00.000Z')).toBe('2026-12-07');
    for (const v of ['', '07/12/2026', null, undefined, 5]) {
      expect(workDateKey(v)).toBe('');
    }
  });

  it('order tanpa Tanggal Pekerjaan tidak bisa digabung', () => {
    expect(combineKey(rkbm('JOB-9', { startDate: '' })).reason).toMatch(
      /JOB-9: belum ada Tanggal Pekerjaan/,
    );
  });
});
