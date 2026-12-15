import { describe, expect, it } from 'vitest';
import { type ContractRateData, jobServiceFee } from './job-fee.js';

const PBM = 'LAYANAN PBM';
const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';
const FENDER = 'LAYANAN JASA FENDER & MOORING';
const CUSTOMS = 'JASA PENGAWASAN KEPABEANAN & COO';

const fee = (
  service: string,
  data: Record<string, unknown>,
  contract: Record<string, unknown> = {},
) =>
  jobServiceFee({ customer: 'PT AMP', service, data }, [
    {
      customerName: 'PT AMP',
      service,
      location: 'Semua Lokasi',
      ...contract,
    } as ContractRateData,
  ]);

describe('jobServiceFee', () => {
  it('RKBM per MT: tonase x tarif kontrak', () => {
    const order = {
      rkbmType: 'Muat',
      chargeUnit: '/MT',
      estimatedTonnage: 5005,
    };
    expect(fee(RKBM, order, { rkbmMuatPerTon: 250 }).amount).toBe(1_251_250);
    expect(
      fee(
        RKBM,
        { ...order, rkbmType: 'Muat & Bongkar' },
        { rkbmMuatPerTon: 250, rkbmBongkarPerTon: 50 },
      ).amount,
    ).toBe(1_501_500);
  });

  it('memakai Final DSR lebih dulu daripada estimasi tonase', () => {
    expect(
      fee(
        PBM,
        { finalDsr: 100, estimatedTonnage: 900 },
        { pbmRatePerTon: 11_000 },
      ).amount,
    ).toBe(1_100_000);
  });

  it('PBM USD: pakai kurs order/kontrak; tanpa kurs ditandai belum bisa dihitung', () => {
    const order = { activityType: 'Ekspor', finalDsr: 1000 };
    const usd = { currency: 'USD', pbmRatePerTon: 0.75 };
    expect(fee(PBM, { ...order, kursFinal: 16_000 }, usd)).toEqual({
      amount: 12_000_000,
      priced: true,
    });
    expect(fee(PBM, order, usd)).toEqual({ amount: 0, priced: false });
  });

  it('Kepabeanan + COO per dokumen, dan Fender + Mooring per MT', () => {
    expect(
      fee(
        CUSTOMS,
        { includeCoo: true, spotDocQty: 2 },
        { kepabeananPerDoc: 1_000_000, cooPerDoc: 250_000 },
      ).amount,
    ).toBe(2_500_000);
    expect(fee(FENDER, { finalDsr: 1000 }).amount).toBe(900_000);
  });

  it('memilih kontrak sesuai End Customer dan tarif per lokasi', () => {
    const contracts: ContractRateData[] = [
      {
        customerName: 'PT AMP',
        service: PBM,
        location: 'Muara Berau',
        pbmRatePerTon: 100,
      },
      {
        customerName: 'PT AMP',
        service: PBM,
        location: 'Muara Berau',
        endCustomer: 'PT KS',
        pbmRatePerTon: 200,
        locationRates: [{ location: 'Jetty CEP', pbmRatePerTon: 300 }],
      },
    ];
    const amount = (data: Record<string, unknown>) =>
      jobServiceFee(
        { customer: 'PT AMP', service: PBM, data: { finalDsr: 10, ...data } },
        contracts,
      ).amount;
    expect(amount({ kegiatanLokasi: 'Muara Berau' })).toBe(1000);
    expect(amount({ kegiatanLokasi: 'Muara Berau', endUser: 'PT KS' })).toBe(
      2000,
    );
    expect(amount({ pol: 'Jetty CEP', endUser: 'PT KS' })).toBe(3000);
    expect(amount({ pol: 'Taboneo', endUser: 'PT KS' })).toBe(0);
  });
});
