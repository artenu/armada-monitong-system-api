import { UnprocessableEntityException } from '@nestjs/common';
import { assertRkbmVessel } from './orders.service.js';

const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';

describe('assertRkbmVessel', () => {
  it('menolak order RKBM tanpa Mother Vessel (422, field vessel)', () => {
    for (const vessel of [undefined, null, '', '  ', '-']) {
      try {
        assertRkbmVessel(RKBM, vessel);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(UnprocessableEntityException);
        expect((e as UnprocessableEntityException).getResponse()).toMatchObject(
          {
            errors: [
              {
                field: 'vessel',
                message: 'Mother Vessel wajib diisi untuk layanan RKBM.',
              },
            ],
          },
        );
      }
    }
  });

  it('menerima RKBM dengan Mother Vessel', () => {
    expect(() => assertRkbmVessel(RKBM, 'MV. HABCO SIRIUS')).not.toThrow();
  });

  it('layanan lain boleh tanpa Mother Vessel', () => {
    for (const service of [
      'LAYANAN PBM',
      'JASA PENGAWASAN KEPABEANAN & COO',
      'FENDER & MOORING',
      undefined,
    ]) {
      expect(() => assertRkbmVessel(service, '')).not.toThrow();
    }
  });
});
