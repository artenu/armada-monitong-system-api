import { describe, expect, it } from 'vitest';
import {
  buildOrderTimeline,
  describeAudit,
  type TimelineAuditRow,
} from './order-timeline.js';

const at = (iso: string) => new Date(iso);
const row = (
  id: number,
  action: string,
  createdAt: string,
  detail: unknown = null,
  userId: string | null = 'u-ops',
): TimelineAuditRow => ({
  id: BigInt(id),
  action,
  userId,
  userName: userId ? 'Rudi' : null,
  detail,
  createdAt: at(createdAt),
});
const actors = new Map([
  ['u-ops', { role: 'operasional', department: '' }],
  ['u-fin', { role: 'finance', department: 'Keuangan' }],
]);

describe('describeAudit', () => {
  it('perubahan status Update Ops menyebut status baru', () => {
    expect(
      describeAudit('order.operational_update', {
        from: 'Operational',
        to: 'Proses Muat',
      }),
    ).toEqual({
      title: 'Update Ops — status menjadi Proses Muat',
      status: 'Proses Muat',
    });
    expect(
      describeAudit('order.operational_update', {
        from: 'Proses Muat',
        to: 'Proses Muat',
      }),
    ).toEqual({ title: 'Data operasional diperbarui' });
  });

  it('posisi armada: satu posisi jadi judul, catatan jadi note', () => {
    expect(
      describeAudit('order.position_update', {
        position: 'Muara Berau Anchorage',
        notes: 'Menunggu giliran sandar',
      }),
    ).toEqual({
      title: 'Posisi armada: Muara Berau Anchorage',
      note: 'Menunggu giliran sandar',
    });
    expect(
      describeAudit('order.position_update', {
        fleetPositions: ['Jetty BET', null, 'Muara Jawa'],
      }),
    ).toEqual({
      title: 'Posisi armada diperbarui',
      note: 'Jetty BET; Muara Jawa',
    });
  });

  it('pembatalan order: kategori di judul, keterangan jadi note', () => {
    expect(
      describeAudit('order.cancel', {
        from: 'Proses Muat',
        to: 'Dibatalkan',
        category: 'Dibatalkan customer',
        reason: 'Kapal dialihkan ke pelabuhan lain',
      }),
    ).toEqual({
      title: 'Order dibatalkan — Dibatalkan customer',
      note: 'Kapal dialihkan ke pelabuhan lain',
      status: 'Dibatalkan',
    });
  });

  it('Selesai Muat: Final DSR atau keterangan belum diisi (RKBM)', () => {
    expect(
      describeAudit('order.complete', {
        from: 'Proses Muat',
        to: 'Siap Ditagihkan',
        finalDsr: 9000,
      }),
    ).toEqual({
      title: 'Selesai Muat/Bongkar — diteruskan ke Finance',
      note: 'Final DSR 9.000 MT',
      status: 'Siap Ditagihkan',
    });
    expect(
      describeAudit('order.complete', {
        to: 'Siap Ditagihkan',
        finalDsr: null,
      })?.note,
    ).toBe('Final DSR belum diisi (memakai estimasi tonase)');
  });

  it('invoice: nomor, pihak & nominal', () => {
    expect(
      describeAudit('invoice.create', {
        invoiceNo: '040/PTB',
        billTo: 'PT Kedap Sayaaq',
        grandTotal: '109987863',
      }),
    ).toEqual({
      title: 'Invoice 040/PTB diterbitkan',
      note: 'Ditagihkan ke PT Kedap Sayaaq · Rp 109.987.863',
    });
    expect(describeAudit('invoice.cancel', { reason: 'Salah input' })).toEqual({
      title: 'Invoice dibatalkan',
      note: 'Salah input',
    });
  });

  it('aksi yang tidak dikenal tidak ditampilkan', () => {
    expect(describeAudit('order.delete', null)).toBeNull();
  });
});

describe('buildOrderTimeline', () => {
  it('urut waktu, dengan divisi dari departemen atau role', () => {
    const timeline = buildOrderTimeline(
      { createdAt: at('2026-12-02T06:30:00Z') },
      [
        row(1, 'order.create', '2026-12-02T06:30:00Z', null, null),
        row(
          3,
          'invoice.received',
          '2026-12-05T02:00:00Z',
          {
            invoiceNo: 'INV-1',
          },
          'u-fin',
        ),
        row(2, 'order.send_to_ops', '2026-12-03T01:00:00Z', {
          from: 'Draft Sales',
          to: 'Operational',
        }),
      ],
      actors,
    );
    expect(timeline.map((e) => e.action)).toEqual([
      'order.create',
      'order.send_to_ops',
      'invoice.received',
    ]);
    expect(timeline[1]).toMatchObject({
      id: '2',
      actor: 'Rudi',
      division: 'Operasional',
      status: 'Operational',
    });
    expect(timeline[2].division).toBe('Keuangan');
    expect(timeline[0].actor).toBeUndefined();
  });

  it('order lama tanpa audit "dibuat": ditambah dari createdAt', () => {
    const timeline = buildOrderTimeline(
      { createdAt: at('2026-11-01T00:00:00Z') },
      [row(9, 'order.update', '2026-11-02T00:00:00Z')],
      actors,
    );
    expect(timeline[0]).toMatchObject({
      id: 'order-created',
      at: '2026-11-01T00:00:00.000Z',
      status: 'Draft Sales',
    });
    expect(timeline).toHaveLength(2);
  });
});
