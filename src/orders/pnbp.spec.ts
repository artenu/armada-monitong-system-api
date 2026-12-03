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

  it('RKBM: barang 50%, tanpa pengawasan & jasa PBM', () => {
    const domestik = quotePnbp(
      {
        service: RKBM,
        activityType: 'Domestik',
        tonnage: 15_480,
        pol: 'Jetty BET',
        pod: 'Muara Berau',
        endUser: 'PT KS',
      },
      RATES,
      CUSTOMERS,
    );
    expect(domestik.lines).toEqual([
      expect.objectContaining({
        key: 'barang',
        ratePerTon: 350,
        amount: 5_418_000,
      }),
    ]);
    expect(domestik.total).toBe(5_418_000);
    const ekspor = quotePnbp(
      {
        service: RKBM,
        activityType: 'Ekspor',
        tonnage: 1000,
        pod: 'Muara Berau',
      },
      RATES,
    );
    expect(ekspor.lines[0].ratePerTon).toBe(700);
  });

  it('lokasi dicari POD -> POL -> Lokasi Kegiatan, yang pertama terdaftar dipakai', () => {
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
    expect(q.total).toBe(300_000);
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
        pol: 'Jetty CEP',
        pod: 'Muara Berau',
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

  it('nama lengkap End User ikut dikenali (Kedap Sayaaq -> KS)', () => {
    expect(
      privateJettyOf(
        { service: PBM, tonnage: 0, pol: 'Jetty KS', endUser: 'PT KS' },
        CUSTOMERS,
      ),
    ).toBe('Jetty KS');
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
