import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InvoicesService } from './invoices.service.js';
import type { OrdersRepository } from './orders.repository.js';
import type { PnbpService } from './pnbp.service.js';

const ORDER = {
  id: 'order-1',
  orderNo: 'JOB-2026-006',
  status: 'Siap Ditagihkan',
  customer: 'PT AEI',
  service: 'JASA PENGAWASAN KEPABEANAN & COO',
};
const USER = { id: 'u1', name: 'Finance', role: 'finance' } as AuthUser;
const BODY = {
  invoiceNo: 'INV-002',
  invoiceDate: '2026-12-14',
  invoiceDocUrl: '/uploads/invoice.pdf',
  subtotal: 14_000_000,
};
const ACTIVE = { invoiceNo: 'INV-001', status: 'Lunas' };

describe('InvoicesService.create: satu invoice aktif per order', () => {
  const outerFindFirst = vi.fn();
  const txFindFirst = vi.fn();
  const txCreate = vi.fn();
  const txLock = vi.fn();
  const txOrder = vi.fn();
  const transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      $executeRaw: txLock,
      invoice: { findFirst: txFindFirst, create: txCreate },
      order: { findUnique: txOrder },
    }),
  );
  const service = new InvoicesService(
    {
      invoice: { findFirst: outerFindFirst },
      $transaction: transaction,
    } as unknown as PrismaService,
    {
      getOrThrow: vi.fn().mockResolvedValue(ORDER),
    } as unknown as OrdersRepository,
    {} as AuditService,
    { getOrThrow: () => 'Asia/Jakarta' } as unknown as ConfigService,
    {} as PnbpService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    txLock.mockResolvedValue(1);
    txOrder.mockResolvedValue({ status: ORDER.status });
  });

  it('menolak (409) bila order masih punya invoice yang belum Batal', async () => {
    outerFindFirst.mockResolvedValue(ACTIVE);

    const error = await service
      .create(ORDER.orderNo, BODY, USER)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain('INV-001');
    expect(outerFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orders: { some: { orderId: ORDER.id } },
          status: { not: 'Batal' },
        },
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('menolak (409) bila order baru saja dikembalikan untuk revisi', async () => {
    outerFindFirst.mockResolvedValue(null);
    txFindFirst.mockResolvedValue(null);
    txOrder.mockResolvedValue({ status: 'Perlu Revisi' });

    await expect(service.create(ORDER.orderNo, BODY, USER)).rejects.toThrow(
      /dikembalikan untuk revisi/,
    );
    expect(txCreate).not.toHaveBeenCalled();
  });

  it('menolak permintaan kedua yang lolos cek awal bersamaan (cek ulang di dalam kunci)', async () => {
    outerFindFirst.mockResolvedValue(null);
    txFindFirst.mockResolvedValue(ACTIVE);

    await expect(service.create(ORDER.orderNo, BODY, USER)).rejects.toThrow(
      ConflictException,
    );
    expect(txLock).toHaveBeenCalledTimes(1);
    expect(txLock.mock.invocationCallOrder[0]).toBeLessThan(
      txFindFirst.mock.invocationCallOrder[0],
    );
    expect(txCreate).not.toHaveBeenCalled();
  });

  it('mengizinkan invoice baru bila invoice sebelumnya sudah Batal', async () => {
    outerFindFirst.mockResolvedValue(null);
    txFindFirst.mockResolvedValue(null);
    // Berhenti tepat setelah insert dipanggil; sisanya (sync order, audit) di luar cakupan tes ini
    txCreate.mockRejectedValue(new Error('stop-after-create'));

    await expect(service.create(ORDER.orderNo, BODY, USER)).rejects.toThrow(
      'stop-after-create',
    );
    expect(txCreate).toHaveBeenCalledTimes(1);
    expect(txCreate.mock.calls[0][0].data).toMatchObject({
      orderId: ORDER.id,
      invoiceNo: 'INV-002',
      billTo: 'PT AEI',
    });
  });
});
