import { UnprocessableEntityException } from '@nestjs/common';
import {
  assertNotBeforeCommenced,
  dayOf,
  requireCompletionDate,
  resolveActualDateChange,
} from './operation-dates.js';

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

describe('Tanggal Selesai Aktual', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-15T03:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const CUSTOMS = 'JASA PENGAWASAN KEPABEANAN & COO';
  const SK = { rkbmMuatDocUrl: '/uploads/sk.pdf' };
  const failure = (run: () => unknown) => {
    try {
      run();
    } catch (e) {
      const body = (e as UnprocessableEntityException).getResponse() as {
        errors: { field: string; message: string }[];
      };
      return body.errors[0];
    }
    throw new Error('seharusnya ditolak');
  };

  it('tombol Selesai: pakai tanggal aktual, lalu tanggal tersimpan, lalu kiriman frontend lama', () => {
    const stored = {
      actualCompleteDate: '2026-12-06',
      vesselCompleteDate: '2026-12-04',
    };
    expect(requireCompletionDate(stored, '2026-12-01')).toBe('2026-12-06');
    expect(
      requireCompletionDate({ vesselCompleteDate: '2026-12-04' }, '2026-12-01'),
    ).toBe('2026-12-04');
    expect(requireCompletionDate({}, '2026-12-01')).toBe('2026-12-01');
    // POL dan Completed hanya jadwal, bukan tanggal selesai
    expect(
      failure(() =>
        requireCompletionDate({
          etaPol: '2026-12-04',
          completedDate: '2026-12-05',
        }),
      ).field,
    ).toBe('completeDate');
  });

  it('ditolak sebelum dokumen wajib terbit', () => {
    const change = { actualCompleteDate: '2026-12-05' };
    expect(
      failure(() => resolveActualDateChange(RKBM, {}, change)).message,
    ).toContain('SK RKBM');
    expect(
      failure(() =>
        resolveActualDateChange(
          CUSTOMS,
          { includeCoo: true, pebDocUrl: 'a', npeDocUrl: 'b' },
          change,
        ),
      ).message,
    ).toContain('COO');
    expect(failure(() => resolveActualDateChange(PBM, {}, change)).field).toBe(
      'actualCompleteDate',
    );
  });

  it('dokumen yang diunggah di simpan yang sama sudah dihitung; job berjalan TIDAK ditandai selesai', () => {
    expect(
      resolveActualDateChange(
        RKBM,
        {},
        { ...SK, actualCompleteDate: '2026-12-05' },
      ),
    ).toEqual({ actualCompleteDate: '2026-12-05' });
  });

  it('koreksi job yang sudah selesai: penanda & tanggal akhir yang sama ikut pindah', () => {
    const stored = {
      ...SK,
      vesselCompleteDate: '2026-12-03',
      loadingEndDate: '2026-12-03',
    };
    expect(
      resolveActualDateChange(RKBM, stored, {
        actualCompleteDate: '2026-12-05',
        // form mengirim ulang tanggal lama
        dischargeEndDate: '2026-12-03',
      }),
    ).toEqual({
      actualCompleteDate: '2026-12-05',
      vesselCompleteDate: '2026-12-05',
      loadingEndDate: '2026-12-05',
      dischargeEndDate: '2026-12-05',
    });
  });

  it('order lama dikirim ulang tanpa perubahan tidak ditolak walau dokumennya tidak ada', () => {
    expect(
      resolveActualDateChange(
        RKBM,
        { vesselCompleteDate: '2026-12-03' },
        { actualCompleteDate: '2026-12-03' },
      ),
    ).toEqual({ actualCompleteDate: '2026-12-03' });
    expect(resolveActualDateChange(RKBM, {}, { etaPol: '2026-12-03' })).toEqual(
      {},
    );
  });

  it('wajib begitu dokumen lengkap; boleh kosong selama dokumen belum lengkap', () => {
    const running = { ...SK, actualCompleteDate: '2026-12-03' };
    const clear = { actualCompleteDate: '' };
    expect(resolveActualDateChange(RKBM, {}, clear)).toEqual({
      actualCompleteDate: null,
    });
    for (const stored of [SK, running]) {
      expect(
        failure(() => resolveActualDateChange(RKBM, stored, clear)).message,
      ).toContain('wajib diisi');
    }
    expect(
      failure(() => resolveActualDateChange(RKBM, {}, { ...SK, ...clear }))
        .field,
    ).toBe('actualCompleteDate');
    expect(
      failure(() =>
        resolveActualDateChange(
          RKBM,
          { ...running, vesselCompleteDate: '2026-12-03' },
          clear,
        ),
      ).message,
    ).toContain('tidak boleh dikosongkan');
  });

  it('tidak boleh di masa depan; hari ini boleh', () => {
    const save = (date: string) => () =>
      resolveActualDateChange(RKBM, SK, { actualCompleteDate: date });
    expect(save('2026-12-15')).not.toThrow();
    expect(failure(save('2026-12-16'))).toEqual({
      field: 'actualCompleteDate',
      message: 'Tanggal Selesai Aktual tidak boleh di masa depan.',
    });
  });

  it('tidak boleh lebih awal dari Commenced', () => {
    expect(
      failure(() =>
        resolveActualDateChange(
          CUSTOMS,
          { pebDocUrl: 'a', npeDocUrl: 'b', commencedDate: '2026-12-05' },
          { actualCompleteDate: '2026-12-04' },
        ),
      ).message,
    ).toContain('Commenced');
  });
});
