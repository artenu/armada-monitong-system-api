import { describe, expect, it } from 'vitest';
import {
  findPnbpRate,
  pnbpFields,
  alatBeratTierFor,
  privateJettyOf,
  quotePnbp,
  type AlatBeratTier,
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
    pbmPerTon: 62.31,
  },
  {
    portName: 'Muara Jawa',
    barangEksporPerTon: 1200,
    barangDomestikPerTon: 600,
    pbmPerTon: 47.13,
  },
  {
    portName: 'Jetty ADP',
    barangEksporPerTon: 700,
    barangDomestikPerTon: 350,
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
  it('PBM Domestik Muara Berau (tanpa tabel alat berat): barang + jasa PBM', () => {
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
      ['jasaPbm', 62.31, 560_790],
    ]);
    expect(q.total).toBe(6_860_790);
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
    expect(q.lines.find((l) => l.key === 'jasaPbm')?.amount).toBe(424_665);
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

  it('jetty private (dipilih di order) = gratis untuk RKBM, PBM tetap bayar', () => {
    const q = quotePnbp(
      {
        service: RKBM,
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
    const pbm = quotePnbp(
      {
        service: PBM,
        tonnage: 5000,
        pol: 'Jetty BET',
        pod: 'Muara Berau',
        polJettyType: 'Private',
      },
      RATES,
    );
    expect(pbm.free).toBe(false);
    expect(pbm.total).toBe(5000 * 700 + Math.round(5000 * 62.31));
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
        service: RKBM,
        tonnage: 5000,
        pod: 'Jetty ADP (Kutai Lama)',
        endUser: 'PT ADP',
      },
      RATES,
      CUSTOMERS,
    );
    expect(adp.free).toBe(true);
    // PBM di jetty milik End User tetap membayar (keputusan 21 Des 2026)
    const pbmAdp = quotePnbp(
      {
        service: PBM,
        tonnage: 5000,
        pol: 'Jetty ADP (Kutai Lama)',
        endUser: 'PT ADP',
      },
      RATES,
      CUSTOMERS,
    );
    expect(pbmAdp).toMatchObject({ free: false, portName: 'Jetty ADP' });
    expect(pbmAdp.total).toBe(5000 * 350 + Math.round(5000 * 62.31));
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

  it('customer BUP (PTB) = gratis untuk RKBM, PBM tetap bayar', () => {
    const q = quotePnbp(
      {
        service: RKBM,
        tonnage: 56_500,
        pod: 'Muara Berau',
        customer: 'PT BUP PTB',
      },
      RATES,
    );
    expect(q).toMatchObject({ free: true, freeReason: 'BUP (PTB)', total: 0 });
    const pbm = quotePnbp(
      {
        service: PBM,
        tonnage: 56_500,
        pod: 'Muara Berau',
        customer: 'PT BUP PTB',
      },
      RATES,
    );
    expect(pbm.free).toBe(false);
    expect(pbm.total).toBeGreaterThan(0);
  });

  it('Muara Berau 21 Des 2026: PBM hanya Jasa PBM 58,94; RKBM tetap 62,31', () => {
    const berau: PnbpRate[] = [
      {
        portName: 'Muara Berau',
        barangEksporPerTon: 0,
        barangDomestikPerTon: 0,
        pbmPerTon: 58.94,
        rkbmPbmPerTon: 62.31,
      },
    ];
    const pbm = quotePnbp(
      {
        service: PBM,
        tonnage: 7500,
        pod: 'Muara Berau',
        activityType: 'Domestik',
      },
      berau,
    );
    // tarif barang 0 tidak ditampilkan; 7.500 x 58,94 = 442.050
    expect(pbm.lines.map((l) => [l.key, l.ratePerTon, l.amount])).toEqual([
      ['jasaPbm', 58.94, 442_050],
    ]);
    expect(pnbpFields(pbm)).toMatchObject({
      pnbpBarangAmount: 0,
      pnbpJasaPbmAmount: 442_050,
      totalPnbpReimbursement: 442_050,
    });
    const rkbm = quotePnbp(
      {
        service: RKBM,
        tonnage: 7500,
        pod: 'Muara Berau',
        activityType: 'Domestik',
      },
      berau,
    );
    // Sama dengan invoice asli INV AMP PNBP: 2.625.000 + 467.325
    expect(rkbm.lines.map((l) => [l.key, l.ratePerTon, l.amount])).toEqual([
      ['barang', 350, 2_625_000],
      ['jasaPbm', 62.31, 467_325],
    ]);
    // Kolom RKBM kosong = pakai tarif PBM
    const fallback = quotePnbp(
      { service: RKBM, tonnage: 1000, pod: 'Muara Berau' },
      [{ ...berau[0], rkbmPbmPerTon: undefined }],
    );
    expect(fallback.lines.find((l) => l.key === 'jasaPbm')?.ratePerTon).toBe(
      58.94,
    );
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
      pnbpPengawasanAmount: 0,
      pnbpJasaPbmAmount: 62_310,
      pnbpAlatBeratAmount: 0,
      totalPnbpReimbursement: 762_310,
    });
    expect(pnbpFields(undefined).totalPnbpReimbursement).toBe(0);
  });
});

describe('PNBP Jasa Alat Berat = tabel harga sewa x 20% (PBM Muara Jawa, 8 Des 2026)', () => {
  // Surat 002/GSB-MAM/VI/2025, kolom Muara Jawa
  const TIERS: AlatBeratTier[] = [
    { minTon: 10_000, maxTon: 29_999, hargaSewa: 154_500_000 },
    { minTon: 30_000, maxTon: 45_999, hargaSewa: 172_000_000 },
    { minTon: 46_000, maxTon: 55_999, hargaSewa: 177_000_000 },
    { minTon: 56_000, maxTon: 60_000, hargaSewa: 182_000_000 },
  ];
  const MJ: PnbpRate = {
    portName: 'Muara Jawa',
    barangEksporPerTon: 1200,
    barangDomestikPerTon: 600,
    pbmPerTon: 47.13,
    alatBeratTiers: TIERS,
  };
  const pbm = (
    tonnage: number,
    extra: Partial<Parameters<typeof quotePnbp>[0]> = {},
  ) =>
    quotePnbp(
      {
        service: PBM,
        tonnage,
        pod: 'Muara Jawa',
        activityType: 'Domestik',
        ...extra,
      },
      [MJ],
    );
  const alatBerat = (tonnage: number) =>
    pbm(tonnage).lines.find((l) => l.key === 'alatBerat')?.amount;

  it('harga sewa tier x 20%', () => {
    expect(alatBerat(10_000)).toBe(30_900_000);
    expect(alatBerat(29_999)).toBe(30_900_000);
    expect(alatBerat(30_000)).toBe(34_400_000);
    expect(alatBerat(46_000)).toBe(35_400_000);
    expect(alatBerat(56_000)).toBe(36_400_000);
    expect(alatBerat(60_000)).toBe(36_400_000);
  });

  it('di luar tabel memakai tier terdekat; tonase desimal di celah tier ikut tier bawah', () => {
    expect(alatBerat(5_500)).toBe(30_900_000);
    expect(alatBerat(75_000)).toBe(36_400_000);
    expect(alatBerat(29_999.5)).toBe(30_900_000);
  });

  it('satu baris alat berat (bukan per MT) setelah barang & jasa PBM, masuk total & field invoice', () => {
    const q = pbm(5_500);
    expect(q.lines.map((l) => l.key)).toEqual([
      'barang',
      'jasaPbm',
      'alatBerat',
    ]);
    const line = q.lines.find((l) => l.key === 'alatBerat');
    expect(line).toMatchObject({
      label: 'PNBP Jasa Alat Berat',
      rateLabel: '20% × Rp 154.500.000, muatan 10.000–29.999 MT',
    });
    // 3.300.000 + 30.900.000 + 259.215
    expect(q.total).toBe(34_459_215);
    expect(pnbpFields(q)).toMatchObject({
      pnbpPengawasanAmount: 0,
      pnbpAlatBeratAmount: 30_900_000,
    });
  });

  it('persentase bisa diatur di Master', () => {
    const q = quotePnbp({ service: PBM, tonnage: 20_000, pod: 'Muara Jawa' }, [
      { ...MJ, alatBeratPercent: 10 },
    ]);
    expect(q.lines.find((l) => l.key === 'alatBerat')?.amount).toBe(15_450_000);
  });

  it('hanya PBM: RKBM, lokasi tanpa tabel (juga batu split), tonase 0, dan PNBP gratis tidak dikenakan', () => {
    const rkbm = quotePnbp(
      { service: RKBM, tonnage: 20_000, pod: 'Muara Jawa' },
      [MJ],
    );
    expect(rkbm.lines.map((l) => l.key)).not.toContain('alatBerat');
    for (const shipmentType of ['Batu Bara', 'Batu Split']) {
      const berau = quotePnbp(
        { service: PBM, tonnage: 20_000, pod: 'Muara Berau', shipmentType },
        RATES,
      );
      expect(berau.lines.map((l) => l.key)).toEqual(['barang', 'jasaPbm']);
      expect(pnbpFields(berau).pnbpAlatBeratAmount).toBe(0);
    }
    expect(alatBerat(0)).toBeUndefined();
    // PBM tidak pernah gratis: jetty private tetap kena alat berat (21 Des 2026)
    expect(
      pbm(20_000, { polJettyType: 'Private' }).lines.map((l) => l.key),
    ).toEqual(['barang', 'jasaPbm', 'alatBerat']);
  });

  it('alatBeratTierFor mengabaikan baris tidak lengkap', () => {
    expect(
      alatBeratTierFor(20_000, [
        { minTon: Number.NaN, hargaSewa: 1 },
        { minTon: 0, hargaSewa: 0 },
        { minTon: 10_000, hargaSewa: 100 },
      ]),
    ).toEqual({ minTon: 10_000, hargaSewa: 100 });
    expect(alatBeratTierFor(20_000, [])).toBeUndefined();
  });
});
