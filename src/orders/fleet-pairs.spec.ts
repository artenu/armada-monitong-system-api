import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  applyFleetDsrDocs,
  applyFleetFinalDsr,
  applyFleetPositions,
  applyTotalFinalDsr,
  type FleetFinalDsrInput,
  type FleetPair,
  legacyFleetPairs,
  orderFleetPairs,
  storedFleetPairs,
} from './fleet-pairs.js';

/** Contoh MV LARUS di Monrep RKBM: satu order, beberapa pasangan, muatan masing-masing */
const larus = (): FleetPair[] => [
  { tugBoat: 'TB ROYAL 1', barge: 'BG ROYAL 3001', tonnage: 7500 },
  { tugBoat: 'TB ROYAL 2', barge: 'BG ROYAL 3002', tonnage: 7500 },
  { tugBoat: 'TB ROYAL 5', barge: 'BG ROYAL 3005', tonnage: 5000 },
];
const rowsOf = (pairs: FleetPair[], dsr: number[]): FleetFinalDsrInput[] =>
  pairs.map((p, i) => ({
    barge: p.barge,
    tugBoat: p.tugBoat,
    finalDsr: dsr[i],
  }));

describe('fleet-pairs', () => {
  it('membaca pasangan tersimpan dan mengabaikan baris kosong / rusak', () => {
    expect(
      storedFleetPairs({
        fleetPairs: [
          { barge: 'BG A', tugBoat: 'TB A' },
          { barge: '', tugBoat: '  ' },
          'rusak',
          null,
        ],
      }),
    ).toEqual([{ barge: 'BG A', tugBoat: 'TB A' }]);
    expect(storedFleetPairs({})).toEqual([]);
  });

  describe('pasangan dari teks lama (order tanpa fleetPairs)', () => {
    it('format "TB / BG" per segmen; segmen tanpa " / " = tongkang saja', () => {
      expect(
        legacyFleetPairs({
          bargeNomination: 'TB A / BG A, TB B / BG B, BG C',
          tugBoat: 'TB A, TB B',
        }),
      ).toEqual([
        { tugBoat: 'TB A', barge: 'BG A' },
        { tugBoat: 'TB B', barge: 'BG B' },
        { tugBoat: '', barge: 'BG C' },
      ]);
    });

    it('daftar tongkang & tug boat dipasangkan sesuai urutan; "-" / kosong diabaikan', () => {
      expect(
        legacyFleetPairs({ bargeNomination: 'BG A, BG B', tugBoat: 'TB A' }),
      ).toEqual([
        { barge: 'BG A', tugBoat: 'TB A' },
        { barge: 'BG B', tugBoat: '' },
      ]);
      expect(legacyFleetPairs({ bargeNomination: '-', tugBoat: '' })).toEqual(
        [],
      );
    });

    it('fleetPairs tersimpan selalu didahulukan', () => {
      const data = {
        fleetPairs: [{ barge: 'BG X', tugBoat: 'TB X' }],
        bargeNomination: 'BG A, BG B',
      };
      expect(orderFleetPairs(data)).toEqual([
        { barge: 'BG X', tugBoat: 'TB X' },
      ]);
      expect(orderFleetPairs({ bargeNomination: 'BG A' })).toEqual([
        { barge: 'BG A', tugBoat: '' },
      ]);
    });
  });

  describe('applyFleetFinalDsr', () => {
    it('menyimpan Final DSR per pasangan dan menjumlahkannya menjadi total order', () => {
      const result = applyFleetFinalDsr(
        larus(),
        rowsOf(larus(), [7300.83, 7300.39, 4996.42]),
        'JOB-2026-001',
      );
      expect(result.finalDsr).toBe(19597.64);
      expect(result.fleetPairs.map((p) => p.finalDsr)).toEqual([
        7300.83, 7300.39, 4996.42,
      ]);
      // Estimasi Sales tetap ada
      expect(result.fleetPairs[2]).toMatchObject({
        barge: 'BG ROYAL 3005',
        tonnage: 5000,
      });
    });

    it('nama dicocokkan tanpa beda huruf besar/kecil & spasi', () => {
      const rows = rowsOf(larus(), [1, 2, 3]).map((r) => ({
        ...r,
        barge: ` ${r.barge.toLowerCase()} `,
      }));
      expect(applyFleetFinalDsr(larus(), rows, 'JOB').finalDsr).toBe(6);
    });

    it('menolak bila jumlah atau urutan armada berbeda dari data tersimpan (layar usang)', () => {
      const two = rowsOf(larus(), [1, 2, 3]).slice(0, 2);
      expect(() => applyFleetFinalDsr(larus(), two, 'JOB')).toThrow(
        ConflictException,
      );
      const swapped = rowsOf(larus(), [1, 2, 3]).reverse();
      expect(() => applyFleetFinalDsr(larus(), swapped, 'JOB')).toThrow(
        ConflictException,
      );
    });

    it('menolak total 0 MT', () => {
      expect(() =>
        applyFleetFinalDsr(larus(), rowsOf(larus(), [0, 0, 0]), 'JOB'),
      ).toThrow(UnprocessableEntityException);
    });

    it('non-RKBM: menolak Final DSR yang dikosongkan', () => {
      const rows = rowsOf(larus(), [1, 2, 3]);
      rows[1] = { ...rows[1], finalDsr: undefined };
      expect(() => applyFleetFinalDsr(larus(), rows, 'JOB')).toThrow(
        UnprocessableEntityException,
      );
    });

    describe('RKBM (optional): Final DSR boleh kosong', () => {
      it('pasangan kosong tidak punya finalDsr; total = jumlah yang terisi', () => {
        const rows = rowsOf(larus(), [7300.83, 0, 0]);
        rows[1] = { ...rows[1], finalDsr: null };
        rows[2] = { ...rows[2], finalDsr: undefined };
        const result = applyFleetFinalDsr(larus(), rows, 'JOB', {
          optional: true,
        });
        expect(result.finalDsr).toBe(7300.83);
        expect(result.fleetPairs.map((p) => p.finalDsr)).toEqual([
          7300.83,
          undefined,
          undefined,
        ]);
        expect('finalDsr' in result.fleetPairs[1]).toBe(false);
      });

      it('semua kosong: total undefined, angka lama pasangan dibuang, dokumen DSR tetap diproses', () => {
        const stored = larus().map((p) => ({ ...p, finalDsr: 10 }));
        const rows: FleetFinalDsrInput[] = stored.map((p, i) => ({
          barge: p.barge,
          tugBoat: p.tugBoat,
          ...(i === 0 ? { finalDsrDocUrl: '/uploads/dsr.pdf' } : {}),
        }));
        const result = applyFleetFinalDsr(stored, rows, 'JOB', {
          optional: true,
        });
        expect(result.finalDsr).toBeUndefined();
        expect(result.fleetPairs.every((p) => p.finalDsr === undefined)).toBe(
          true,
        );
        expect(result.fleetPairs[0].finalDsrDocUrl).toBe('/uploads/dsr.pdf');
      });

      it('total 0 MT diterima', () => {
        const result = applyFleetFinalDsr(
          larus(),
          rowsOf(larus(), [0, 0, 0]),
          'JOB',
          { optional: true },
        );
        expect(result.finalDsr).toBe(0);
      });
    });

    it('order lama tanpa fleetPairs tersimpan: baris kiriman menjadi daftar pasangan', () => {
      const result = applyFleetFinalDsr(
        [],
        [{ barge: ' BG X ', tugBoat: 'TB X', finalDsr: 100.5 }],
        'JOB',
      );
      expect(result).toEqual({
        finalDsr: 100.5,
        fleetPairs: [{ barge: 'BG X', tugBoat: 'TB X', finalDsr: 100.5 }],
      });
    });
  });

  describe('applyTotalFinalDsr (frontend lama: total saja)', () => {
    it('tanpa pasangan: tidak mengubah fleetPairs', () => {
      expect(applyTotalFinalDsr([], 5000)).toBeUndefined();
    });

    it('satu pasangan: total milik pasangan itu', () => {
      expect(applyTotalFinalDsr([larus()[0]], 7300)?.[0].finalDsr).toBe(7300);
    });

    it('beberapa pasangan: angka per pasangan lama dibuang agar tidak bertentangan', () => {
      const completed = applyFleetFinalDsr(
        larus(),
        rowsOf(larus(), [1, 2, 3]),
        'JOB',
      ).fleetPairs;
      const result = applyTotalFinalDsr(completed, 9000);
      expect(result?.every((p) => p.finalDsr === undefined)).toBe(true);
      expect(result?.[0].barge).toBe('BG ROYAL 3001');
    });
  });

  describe('applyFleetPositions', () => {
    const now = new Date('2026-12-02T06:00:00Z');
    const ctx = { userName: 'Ops', notes: 'Cuaca baik', now };

    it('mengubah posisi pasangan yang diisi dan mencatat riwayatnya sendiri-sendiri', () => {
      const rows = larus().map((p, i) => ({
        barge: p.barge,
        tugBoat: p.tugBoat,
        position: i === 1 ? '' : `Muara Berau ${i}`,
        positionUpdatedAt: '2026-12-02T13:00',
      }));
      const result = applyFleetPositions(larus(), rows, 'JOB', ctx);
      expect(result[0]).toMatchObject({
        position: 'Muara Berau 0',
        positionUpdatedAt: '2026-12-02T13:00',
        positionHistory: [
          {
            position: 'Muara Berau 0',
            timestamp: '2026-12-02T13:00',
            notes: 'Cuaca baik',
            updatedBy: 'Ops',
          },
        ],
      });
      // Posisi kosong = pasangan itu tidak diubah
      expect(result[1]).toEqual(larus()[1]);
    });

    it('menambah riwayat dari posisi tersimpan sebelumnya', () => {
      const first = applyFleetPositions(
        larus(),
        larus().map((p) => ({
          ...p,
          position: 'Jetty CEP',
          positionUpdatedAt: '2026-12-01T08:00',
        })),
        'JOB',
        ctx,
      );
      const second = applyFleetPositions(
        first,
        larus().map((p) => ({
          ...p,
          position: 'Muara Jawa',
          positionUpdatedAt: '2026-12-02T09:00',
        })),
        'JOB',
        ctx,
      );
      expect(second[2].positionHistory?.map((h) => h.position)).toEqual([
        'Jetty CEP',
        'Muara Jawa',
      ]);
      expect(second[2].position).toBe('Muara Jawa');
    });

    it('menolak order tanpa pasangan armada dan daftar yang tidak cocok', () => {
      expect(() =>
        applyFleetPositions([], [{ barge: 'A', tugBoat: 'B' }], 'JOB', ctx),
      ).toThrow(UnprocessableEntityException);
      expect(() =>
        applyFleetPositions(
          larus(),
          [{ barge: 'A', tugBoat: 'B' }],
          'JOB',
          ctx,
        ),
      ).toThrow(ConflictException);
    });
  });

  describe('dokumen DSR per pasangan', () => {
    const doc = '/uploads/3f2b9c1e-6d1a-4c55-9e0b-2a7d8f1c0b11.pdf';

    it('disimpan per pasangan bersama Final DSR; nama default dari URL', () => {
      const rows = rowsOf(larus(), [1, 2, 3]);
      rows[0] = {
        ...rows[0],
        finalDsrDocUrl: doc,
        finalDsrDocName: 'DSR 3001.pdf',
      };
      rows[1] = { ...rows[1], finalDsrDocUrl: doc };
      const { fleetPairs } = applyFleetFinalDsr(larus(), rows, 'JOB-2026-001');
      expect(fleetPairs[0]).toMatchObject({
        finalDsrDocUrl: doc,
        finalDsrDocName: 'DSR 3001.pdf',
      });
      expect(fleetPairs[1].finalDsrDocName).toBe(
        '3f2b9c1e-6d1a-4c55-9e0b-2a7d8f1c0b11.pdf',
      );
      // Opsional: pasangan tanpa dokumen tetap boleh selesai
      expect(fleetPairs[2].finalDsrDocUrl).toBeUndefined();
    });

    it('tidak dikirim = dokumen lama dipertahankan; "" = dihapus', () => {
      const stored = larus().map((p) => ({
        ...p,
        finalDsrDocUrl: doc,
        finalDsrDocName: 'lama.pdf',
      }));
      const rows = rowsOf(stored, [1, 2, 3]);
      rows[1] = { ...rows[1], finalDsrDocUrl: '' };
      const { fleetPairs } = applyFleetFinalDsr(stored, rows, 'JOB-2026-001');
      expect(fleetPairs[0].finalDsrDocName).toBe('lama.pdf');
      expect(fleetPairs[1]).not.toHaveProperty('finalDsrDocUrl');
      expect(fleetPairs[1]).not.toHaveProperty('finalDsrDocName');
    });

    it('Final DSR total saja tidak menghapus dokumen per pasangan', () => {
      const stored = larus().map((p) => ({ ...p, finalDsrDocUrl: doc }));
      expect(
        applyTotalFinalDsr(stored, 20000)?.every(
          (p) => p.finalDsrDocUrl === doc,
        ),
      ).toBe(true);
    });
  });

  describe('applyFleetDsrDocs (lengkapi dokumen setelah selesai)', () => {
    const doc = '/uploads/a1b2c3.pdf';
    const done = (): FleetPair[] =>
      larus().map((p, i) => ({ ...p, finalDsr: [7000, 7100, 4900][i] }));
    const refs = (pairs: FleetPair[]) =>
      pairs.map((p) => ({ barge: p.barge, tugBoat: p.tugBoat }));

    it('hanya dokumen yang berubah; angka Final DSR tetap', () => {
      const rows = refs(done());
      rows[1] = { ...rows[1], finalDsrDocUrl: doc } as (typeof rows)[number];
      const result = applyFleetDsrDocs(done(), rows, 'JOB-2026-001');
      expect(result.map((p) => p.finalDsr)).toEqual([7000, 7100, 4900]);
      expect(result[1].finalDsrDocUrl).toBe(doc);
      expect(result[0].finalDsrDocUrl).toBeUndefined();
    });

    it('daftar armada beda -> 409; order tanpa pasangan -> 422', () => {
      expect(() =>
        applyFleetDsrDocs(done(), refs(done()).slice(0, 2), 'JOB-2026-001'),
      ).toThrow(ConflictException);
      expect(() => applyFleetDsrDocs([], [], 'JOB-2026-001')).toThrow(
        UnprocessableEntityException,
      );
    });
  });
});
