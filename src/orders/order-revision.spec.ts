import { ConflictException } from '@nestjs/common';
import {
  assertRevisionTarget,
  forwardToOps,
  missingOpsResults,
  salesRevisionChanges,
} from './order-revision.js';
import { describeAudit } from './order-timeline.js';

const CUSTOMS = 'JASA PENGAWASAN KEPABEANAN & COO';
const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';
const A = {
  tugBoat: 'TB A',
  barge: 'BG A',
  tonnage: 5000,
  finalDsr: 4900.5,
  finalDsrDocUrl: '/uploads/a.pdf',
  position: 'Muara Berau',
};
const B = { tugBoat: 'TB B', barge: 'BG B', tonnage: 5000, finalDsr: 5100 };
const data = {
  finalDsr: 10_000.5,
  pebDocUrl: '/uploads/peb.pdf',
  npeDocUrl: '/uploads/npe.pdf',
  fleetPairs: [A, B],
};
const order = { service: CUSTOMS, data };
const row = (tugBoat: string, barge: string, tonnage = 5000) => ({
  tugBoat,
  barge,
  tonnage,
});

describe('salesRevisionChanges', () => {
  it('menolak perubahan layanan, menerima layanan yang sama', () => {
    expect(() =>
      salesRevisionChanges(order, { service: 'LAYANAN PBM' }),
    ).toThrow();
    expect(
      salesRevisionChanges(order, { service: CUSTOMS, customer: 'PT X' }),
    ).toEqual({ service: CUSTOMS, customer: 'PT X' });
  });

  it('mengabaikan hasil Operasional kiriman Sales', () => {
    expect(
      salesRevisionChanges(order, {
        finalDsr: 1,
        actualCompleteDate: '2026-01-01',
        position: 'X',
        pod: 'Samarinda',
      }),
    ).toEqual({ pod: 'Samarinda' });
  });

  it('koreksi nama armada mempertahankan Final DSR, dokumen, dan posisi', () => {
    const res = salesRevisionChanges(order, {
      fleetPairs: [row('TB A', 'BG KOREKSI', 6000), row('TB B', 'BG B')],
    });
    expect(res.fleetPairs).toEqual([
      { ...A, barge: 'BG KOREKSI', tonnage: 6000 },
      B,
    ]);
    expect(res.finalDsr).toBe(10_000.5);
  });

  it('urutan armada berubah: Final DSR mengikuti nama, bukan urutan', () => {
    const res = salesRevisionChanges(order, {
      fleetPairs: [row('tb b', 'bg b'), row('TB A', 'BG A')],
    });
    expect(res.fleetPairs).toMatchObject([
      { finalDsr: 5100 },
      { finalDsr: 4900.5 },
    ]);
  });

  it('armada dihapus: total Final DSR dihitung ulang', () => {
    const res = salesRevisionChanges(order, {
      fleetPairs: [row('TB B', 'BG B')],
    });
    expect(res.finalDsr).toBe(5100);
  });

  it('angka Final DSR per armada dari Sales tidak dipakai', () => {
    const res = salesRevisionChanges(order, {
      fleetPairs: [
        { ...A, finalDsr: 1 },
        B,
        { ...row('TB C', 'BG C'), finalDsr: 99 },
      ],
    });
    expect(res.finalDsr).toBe(10_000.5);
    expect((res.fleetPairs as object[])[2]).toEqual(row('TB C', 'BG C'));
  });

  it('order lama yang hanya punya total: total tetap', () => {
    const res = salesRevisionChanges(
      {
        service: CUSTOMS,
        data: { finalDsr: 9000, fleetPairs: [row('TB A', 'BG A')] },
      },
      { fleetPairs: [row('TB A', 'BG Z')] },
    );
    expect(res).not.toHaveProperty('finalDsr');
  });
});

describe('missingOpsResults', () => {
  it('kosong bila semua sudah lengkap', () => {
    expect(missingOpsResults(CUSTOMS, data)).toEqual([]);
  });

  it('armada baru tanpa Final DSR dan COO baru harus dilengkapi Operasional', () => {
    const missing = missingOpsResults(CUSTOMS, {
      ...data,
      includeCoo: true,
      fleetPairs: [A, B, row('TB C', 'BG C')],
    });
    expect(missing).toEqual([
      'COO (Certificate of Origin)',
      'Final DSR TB C / BG C',
    ]);
  });

  it('RKBM: Final DSR opsional, SK tetap wajib', () => {
    const muat = { rkbmType: 'Muat', rkbmMuatDocUrl: '/uploads/sk.pdf' };
    expect(missingOpsResults(RKBM, muat)).toEqual([]);
    expect(
      missingOpsResults(RKBM, { ...muat, rkbmType: 'Muat & Bongkar' }),
    ).toEqual(['SK RKBM Bongkar']);
  });
});

describe('assertRevisionTarget', () => {
  const returned = {
    orderNo: 'JOB-2026-001',
    status: 'Perlu Revisi',
    data: { revisionTarget: 'Sales' },
  };

  it('hanya tim tujuan yang bisa menyelesaikan revisi', () => {
    expect(() => assertRevisionTarget(returned, 'Sales')).not.toThrow();
    expect(() => assertRevisionTarget(returned, 'Operasional')).toThrow(
      ConflictException,
    );
  });

  it('tidak berlaku untuk order yang tidak direvisi', () => {
    const running = { ...returned, status: 'Proses Muat', data: {} };
    expect(() => assertRevisionTarget(running, 'Operasional')).not.toThrow();
  });
});

describe('timeline revisi', () => {
  it('mencatat tujuan, alasan, dan selesainya revisi', () => {
    expect(
      describeAudit('order.revision_request', {
        from: 'Siap Ditagihkan',
        to: 'Perlu Revisi',
        target: 'Sales',
        reason: 'Customer salah',
      }),
    ).toEqual({
      title: 'Dikembalikan ke Sales untuk revisi',
      note: 'Customer salah',
      status: 'Perlu Revisi',
    });
    expect(describeAudit('order.complete', { revision: true })?.title).toBe(
      'Revisi selesai — dikirim kembali ke Finance',
    );
  });
});

describe('forwardToOps', () => {
  const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';
  const ready = { rkbmType: 'Muat', rkbmDocUrl: '/uploads/sk.pdf' };

  it('dikembalikan ke kedua tim: lanjut ke Operasional dengan alasan Finance', () => {
    const data = { ...ready, revisionOpsReason: 'Dokumen SK tertukar' };
    expect(forwardToOps({ service: RKBM, data }, 'Sales A')).toEqual({
      revisionTarget: 'Operasional',
      revisionReason: 'Dokumen SK tertukar',
      revisionOpsReason: null,
    });
  });

  it('alasan Finance digabung dengan hasil Operasional yang belum lengkap', () => {
    const data = { rkbmType: 'Muat', revisionOpsReason: 'Tanggal salah' };
    expect(
      forwardToOps({ service: RKBM, data }, 'Sales A')?.revisionReason,
    ).toMatch(/^Tanggal salah \(Perlu dilengkapi Operasional: .+\)$/);
  });

  it('hanya Sales dan semua lengkap: langsung ke Finance', () => {
    expect(forwardToOps({ service: RKBM, data: ready }, 'Sales A')).toBeNull();
  });
});

describe('timeline revisi dua tim', () => {
  it('mencatat alasan tiap tim', () => {
    expect(
      describeAudit('order.revision_request', {
        to: 'Perlu Revisi',
        target: 'Sales & Operasional',
        reason: 'Tarif salah',
        opsReason: 'SK tertukar',
      }),
    ).toMatchObject({
      title: 'Dikembalikan ke Sales & Operasional untuk revisi',
      note: 'Sales: Tarif salah\nOperasional: SK tertukar',
    });
  });
});
