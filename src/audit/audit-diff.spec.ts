import { describe, expect, it } from 'vitest';
import { changedFields } from './audit-diff.js';

describe('changedFields', () => {
  it('hanya mencatat field yang berubah, dengan nilai lama & baru', () => {
    expect(
      changedFields(
        { id: 'PNBP-MJ-001', pengawasanPerTon: 47.13, pbmPerTon: 62.31 },
        { id: 'PNBP-MJ-001', pengawasanPerTon: 47.13, pbmPerTon: 47.13 },
      ),
    ).toEqual({ pbmPerTon: { from: 62.31, to: 47.13 } });
  });

  it('field baru / dihapus tercatat dengan null', () => {
    expect(changedFields({ notes: 'lama' }, { skRef: 'PP 15/2016' })).toEqual({
      notes: { from: 'lama', to: null },
      skRef: { from: null, to: 'PP 15/2016' },
    });
  });

  it('data baru (create): semua field dari null; id diabaikan', () => {
    expect(
      changedFields(undefined, { id: 'X', portName: 'Jetty BET' }),
    ).toEqual({ portName: { from: null, to: 'Jetty BET' } });
  });

  it('tanpa perubahan = objek kosong', () => {
    expect(changedFields({ a: [1, 2] }, { a: [1, 2] })).toEqual({});
  });
});
