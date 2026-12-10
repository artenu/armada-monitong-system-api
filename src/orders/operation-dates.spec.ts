import { UnprocessableEntityException } from '@nestjs/common';
import { assertNotBeforeCommenced, dayOf } from './operation-dates.js';

const PBM = 'LAYANAN PBM';
const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';

describe('dayOf', () => {
  it('mengambil bagian tanggal saja', () => {
    expect(dayOf('2026-12-10T08:30')).toBe('2026-12-10');
    expect(dayOf('')).toBeUndefined();
    expect(dayOf(undefined)).toBeUndefined();
  });
});

describe('assertNotBeforeCommenced', () => {
  const check = (service: string, start?: string, end?: string) => () =>
    assertNotBeforeCommenced(
      service,
      start,
      end,
      'completeDate',
      'Tanggal selesai',
    );

  it('menolak tanggal selesai sebelum Commenced', () => {
    expect(check(PBM, '2026-12-05', '2026-12-04')).toThrow(
      UnprocessableEntityException,
    );
  });

  it('menerima hari yang sama, sesudahnya, atau bila salah satu kosong', () => {
    expect(check(PBM, '2026-12-05', '2026-12-05T17:00')).not.toThrow();
    expect(check(PBM, '2026-12-05', '2026-12-06')).not.toThrow();
    expect(check(PBM, undefined, '2026-12-01')).not.toThrow();
    expect(check(PBM, '2026-12-05', undefined)).not.toThrow();
  });

  it('RKBM tidak diblokir (tidak ada input Commenced)', () => {
    expect(check(RKBM, '2026-12-05', '2026-12-04')).not.toThrow();
  });
});
