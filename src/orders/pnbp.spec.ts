import { describe, expect, it } from 'vitest';
import {
  findPnbpRate,
  pnbpFields,
  privateJettyOf,
  quotePnbp,
  type PnbpCustomer,
  type PnbpRate,
} from './pnbp.js';

const PBM = 'LAYANAN PBM';
const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';

// Sama dengan Master PNBP di database dev (3 Des 2026)
const RATES: PnbpRate[] = [
  {
    portName: 'Muara Berau',
    barangEksporPerTon: 1400,
    barangDomestikPerTon: 700,
    pengawasanPerTon: 58.94,
    pbmPerTon: 62.31,
  },
  {
    portName: 'Muara Jawa',
    barangEksporPerTon: 1200,
    barangDomestikPerTon: 600,
    pengawasanPerTon: 47.13,
    pbmPerTon: 47.13,
  },
  {
    portName: 'Jetty ADP',
    barangEksporPerTon: 700,
    barangDomestikPerTon: 350,
    pengawasanPerTon: 58.94,
    pbmPerTon: 62.31,
  },
];
const CUSTOMERS: PnbpCustomer[] = [
  { kode: 'CEP', nama: 'PT CEP' },
  { kode: 'ADP', nama: 'PT ADP', namaLengkap: 'PT Alfara Delta Persada' },
  { kode: 'KS', nama: 'PT KS', namaLengkap: 'PT Kedap Sayaaq' },
];

describe('findPnbpRate', () => {
  it('cocok persis tanpa beda huruf besar/kecil & spasi', () => {
    expect(findPnbpRate('  muara   BERAU ', RATES)?.portName).toBe(
      'Muara Berau',
    );
  });

  it('nama tarif utuh di dalam lokasi order', () => {
    expect(findPnbpRate('Jetty ADP (Kutai Lama)', RATES)?.portName).toBe(
      'Jetty ADP',
    );
    expect(findPnbpRate('Muara Berau Anchorage', RATES)?.portName).toBe(
      'Muara Berau',
    );
  });

  it('tidak mencocokkan potongan kata atau kebalikannya', () => {
    expect(findPnbpRate('Muara', RATES)).toBeUndefined();
    expect(findPnbpRate('PLTU Muara Jawa', RATES)?.portName).toBe('Muara Jawa');
    expect(findPnbpRate('Jetty ADPX', RATES)).toBeUndefined();
    expect(findPnbpRate('PLTU Paiton', RATES)).toBeUndefined();
  });
});

describe('quotePnbp', () => {
  it('PBM Domestik Muara Berau: barang + pengawasan + jasa PBM', () => {
    const q = quotePnbp(
      {
        service: PBM,
        activityType: 'Domestik',
        tonnage: 9000,
        pod: 'Muara Berau',
        pol: 'Muara Berau',
        endUser: 'PT KS',
      },
      RATES,
      CUSTOMERS,
    );
    expect(q.applicable).toBe(true);
    expect(q.hasMasterRate).toBe(true);
    expect(q.portName).toBe('Muara Berau');
    expect(q.lines.map((l) => [l.key, l.ratePerTon, l.amount])).toEqual([
      ['barang', 700, 6_300_000],
      ['pengawasan', 58.94, 530_460],
      ['jasaPbm', 62.31, 560_790],
    ]);
    expect(q.total).toBe(7_391_250);
  });

  it('PBM Ekspor memakai tarif barang ekspor; desimal dibulatkan ke rupiah', () => {
    const q = quotePnbp(
      {
        service: PBM,
        activityType: 'Ekspor',
        tonnage: 9010.5,
        pod: 'Muara Jawa',
      },
      RATES,
    );
    expect(q.activity).toBe('Ekspor/Impor');
    expect(q.lines[0]).toMatchObject({ ratePerTon: 1200, amount: 10_812_600 });
    // 9010,5 x 47,13 = 424.664,865 -> 424.665
    expect(q.lines[1].amount).toBe(424_665);
  });

  it('PBM batu split memakai tarif pengawasan khusus', () => {
    const q = quotePnbp(
      {
        service: PBM,
        tonnage: 1000,
        pod: 'Muara Berau',
        shipmentType: 'Batu Split',
      },
      RATES,
    );
    expect(q.lines[1]).toMatchObject({ ratePerTon: 353.75, amount: 353_750 });
  });

  it('RKBM rumus user (contoh 7.500 MT): barang 350/700 tetap + jasa PBM 62,31 (= invoice INV AMP PNBP)', () => {
    const base = { service: RKBM, tonnage: 7500, pod: 'Muara Berau' };
    const lokal = quotePnbp({ ...base, activityType: 'Domestik' }, RATES);
    // Sama dengan invoice asli MV Aman Sukses: 7.500 x 350 = 2.625.000; 7.500 x 62,31 = 467.325
    expect(
      lokal.lines.map((l) => [l.key, l.label, l.ratePerTon, l.amount]),
    ).toEqual([
      ['barang', 'PNBP Jasa Barang Muatan (Domestik)', 350, 2_625_000],
      ['jasaPbm', 'PNBP Jasa PBM Muatan', 62.31, 467_325],
    ]);
    expect(lokal.total).toBe(3_092_325);
    for (const activityType of ['Ekspor', 'Impor']) {
      const ekspor = quotePnbp({ ...base, activityType }, RATES);
      // 7.500 x 700 = 5.250.000
      expect(ekspor.activity).toBe('Ekspor/Impor');
      expect(ekspor.lines.map((l) => [l.key, l.ratePerTon, l.amount])).toEqual([
        ['barang', 700, 5_250_000],
        ['jasaPbm', 62.31, 467_325],
      ]);
      expect(ekspor.total).toBe(5_717_325);
    }
  });

  it('RKBM: tarif barang tidak dari Master, tanpa pengawasan', () => {
    // Master Muara Jawa: barang 600/1.200, jasa PBM 47,13
    const q = quotePnbp(
      {
        service: RKBM,
        tonnage: 1000,
        pod: 'PLTU Paiton',
        pol: 'Muara Jawa',
        endUser: 'PT KS',
      },
      RATES,
      CUSTOMERS,
    );
    expect(q.portName).toBe('Muara Jawa');
    expect(q.lines.map((l) => l.key)).toEqual(['barang', 'jasaPbm']);
    // 1.000 x 350 + 1.000 x 47,13
    expect(q.total).toBe(397_130);
  });

  it('lokasi belum ada di Master PNBP: Rp 0 dengan hasMasterRate false', () => {
    const q = quotePnbp(
      { service: PBM, tonnage: 5000, pod: 'Pelabuhan Maspion' },
      RATES,
    );
    expect(q).toMatchObject({
      applicable: true,
      hasMasterRate: false,
      portName: 'Pelabuhan Maspion',
      total: 0,
      lines: [],
    });
  });

  it('Kepabeanan & Fender tidak dikenai PNBP', () => {
    for (const service of [
      'JASA PENGAWASAN KEPABEANAN & COO',
      'LAYANAN JASA FENDER & MOORING',
    ]) {
      const q = quotePnbp(
        { service, tonnage: 5000, pod: 'Muara Berau' },
        RATES,
      );
      expect(q.applicable).toBe(false);
      expect(q.total).toBe(0);
    }
  });

  it('jetty private (dipilih di order) = gratis', () => {
    const q = quotePnbp(
      {
        service: PBM,
        tonnage: 5000,
        pol: 'Jetty BET',
        pod: 'Muara Berau',
        polJettyType: 'Private',
      },
      RATES,
    );
    expect(q).toMatchObject({
      free: true,
      freeReason: 'Jetty Private',
      total: 0,
    });
  });

  it('jetty milik End User = gratis (CEP <-> Jetty CEP, ADP <-> Jetty ADP)', () => {
    const cep = quotePnbp(
      {
        service: RKBM,
        tonnage: 5000,
        pol: 'Muara Berau',
        pod: 'Jetty CEP',
        endUser: 'PT CEP',
      },
      RATES,
      CUSTOMERS,
    );
    expect(cep).toMatchObject({ free: true, freeJetty: 'Jetty CEP', total: 0 });
    const adp = quotePnbp(
      {
        service: PBM,
        tonnage: 5000,
        pol: 'Jetty ADP (Kutai Lama)',
        endUser: 'PT ADP',
      },
      RATES,
      CUSTOMERS,
    );
    expect(adp.free).toBe(true);
  });

  it('RKBM hanya melihat POD: POL Jetty CEP -> POD PLTU Paiton tetap berbayar (kasus 5 Des 2026)', () => {
    const input = {
      service: RKBM,
      customer: 'PT AMP',
      endUser: 'PT CEP',
      activityType: 'Lokal',
      shipmentType: 'Batu Bara',
      tonnage: 8000,
      pol: 'Jetty CEP',
      pod: 'PLTU Paiton',
      polJettyType: 'Public',
    };
    expect(privateJettyOf(input, CUSTOMERS)).toBeUndefined();
    const q = quotePnbp(
      input,
      [
        ...RATES,
        { portName: 'Jetty CEP', barangDomestikPerTon: 700, pbmPerTon: 62.31 },
      ],
      CUSTOMERS,
    );
    expect(q.free).toBe(false);
    // POD tidak ada di Master PNBP -> tarif dari POL
    expect(q.portName).toBe('Jetty CEP');
    expect(q.total).toBe(8000 * 350 + Math.round(8000 * 62.31));
    // PBM tetap memeriksa POL
    expect(privateJettyOf({ ...input, service: PBM }, CUSTOMERS)).toBe(
      'Jetty CEP',
    );
  });

  it('RKBM: Tipe Jetty Private dipilih manual memakai nama POD', () => {
    const q = quotePnbp(
      {
        service: RKBM,
        tonnage: 1000,
        pol: 'Muara Berau',
        pod: 'Jetty BET',
        polJettyType: 'Private',
      },
      RATES,
    );
    expect(q).toMatchObject({ free: true, freeJetty: 'Jetty BET', total: 0 });
  });

  it('jetty milik customer lain tetap berbayar', () => {
    const q = quotePnbp(
      {
        service: PBM,
        tonnage: 1000,
        pol: 'Jetty ADP (Kutai Lama)',
        endUser: 'PT KS',
      },
      RATES,
      CUSTOMERS,
    );
    expect(q.free).toBe(false);
    expect(q.portName).toBe('Jetty ADP');
    expect(q.total).toBeGreaterThan(0);
  });

  it('customer BUP (PTB) = gratis', () => {
    const q = quotePnbp(
      {
        service: PBM,
        tonnage: 56_500,
        pod: 'Muara Berau',
        customer: 'PT BUP PTB',
      },
      RATES,
    );
    expect(q).toMatchObject({ free: true, freeReason: 'BUP (PTB)', total: 0 });
  });

  it('tonase kosong/negatif dihitung 0', () => {
    const q = quotePnbp(
      { service: PBM, tonnage: Number.NaN, pod: 'Muara Berau' },
      RATES,
    );
    expect(q.tonnage).toBe(0);
    expect(q.total).toBe(0);
  });
});

describe('privateJettyOf', () => {
  it('kata "Private" saja tidak cukup: jetty harus milik End User (kasus 7 Des 2026)', () => {
    const paiton = 'PLTU Paiton Energy Private Jetty, Probolinggo, East Java';
    const input = {
      service: RKBM,
      customer: 'PT AMP',
      endUser: 'PT CEP',
      tonnage: 7500,
      pod: paiton,
    };
    expect(privateJettyOf(input, CUSTOMERS)).toBeUndefined();
    expect(
      quotePnbp(
        input,
        [...RATES, { portName: paiton, pbmPerTon: 62.31 }],
        CUSTOMERS,
      ),
    ).toMatchObject({ free: false, total: 7500 * 350 + 467_325 });
    // Jetty milik End User tetap gratis
    expect(
      privateJettyOf({ ...input, pod: 'Jetty CEP Private' }, CUSTOMERS),
    ).toBe('Jetty CEP Private');
  });

  it('"Public"/"Umum" dan lokasi non-jetty tidak dianggap private', () => {
    expect(
      privateJettyOf(
        {
          service: PBM,
          tonnage: 0,
          pol: 'Jetty CEP Public',
          endUser: 'PT CEP',
        },
        CUSTOMERS,
      ),
    ).toBeUndefined();
    expect(
      privateJettyOf(
        { service: PBM, tonnage: 0, pol: 'Muara Berau', endUser: 'PT CEP' },
        CUSTOMERS,
      ),
    ).toBeUndefined();
  });

  it('hanya CEP <-> Jetty CEP dan ADP <-> Jetty ADP (keputusan 7 Des 2026)', () => {
    const at = (pol: string, endUser: string) =>
      privateJettyOf({ service: PBM, tonnage: 0, pol, endUser }, CUSTOMERS);
    expect(at('Jetty CEP', 'PT CEP')).toBe('Jetty CEP');
    expect(at('Jetty ADP (Kutai Lama)', 'PT ADP')).toBe(
      'Jetty ADP (Kutai Lama)',
    );
    // nama lengkap / format "kode - nama lengkap" ikut dikenali
    expect(at('Jetty ADP (Kutai Lama)', 'PT Alfara Delta Persada')).toBe(
      'Jetty ADP (Kutai Lama)',
    );
    expect(at('Jetty CEP', 'PT CEP - PT Cristian Eka Pratama')).toBe(
      'Jetty CEP',
    );
    // jetty milik pasangan lain
    expect(at('Jetty ADP (Kutai Lama)', 'PT CEP')).toBeUndefined();
    expect(at('Jetty CEP', 'PT ADP')).toBeUndefined();
    // customer lain tidak otomatis private walau namanya ada di jetty
    expect(at('Jetty Kedap Sayaq', 'PT KS')).toBeUndefined();
    expect(at('Jetty KS', 'PT KS')).toBeUndefined();
    expect(at('Jetty BET', 'PT BET')).toBeUndefined();
    // tanpa End User
    expect(at('Jetty CEP', '')).toBeUndefined();
  });
});

describe('pnbpFields', () => {
  it('memetakan rincian ke field lama order/invoice', () => {
    const q = quotePnbp(
      { service: PBM, tonnage: 1000, pod: 'Muara Berau' },
      RATES,
    );
    expect(pnbpFields(q)).toEqual({
      pnbpBarangAmount: 700_000,
      pnbpPengawasanAmount: 58_940,
      pnbpJasaPbmAmount: 62_310,
      totalPnbpReimbursement: 821_250,
    });
    expect(pnbpFields(undefined).totalPnbpReimbursement).toBe(0);
  });
});
