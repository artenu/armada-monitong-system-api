import { ConflictException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import {
  omitKeys,
  validateFlexible,
  validationException,
} from '../common/validation.js';
import { vesselKey } from './combined-invoice.js';
import { OrderCoreDto } from './dto/order.dto.js';
import { buildOrderTimeline } from './order-timeline.js';
import { DRAFT_STATUS, PROTECTED_ORDER_KEYS } from './order-workflow.js';
import { OrdersRepository } from './orders.repository.js';
import { serviceKind } from './required-docs.js';

/**
 * Mother Vessel wajib untuk RKBM (keputusan 17 Des 2026): invoice gabungan RKBM dikelompokkan per
 * customer + Mother Vessel. Dicek saat order dibuat, diubah, dan dikirim ke Operasional.
 */
export const assertRkbmVessel = (service: unknown, vessel: unknown) => {
  if (serviceKind(typeof service === 'string' ? service : '') !== 'rkbm')
    return;
  if (vesselKey(vessel)) return;
  throw validationException([
    {
      field: 'vessel',
      message: 'Mother Vessel wajib diisi untuk layanan RKBM.',
    },
  ]);
};

/** Order tahap Sales: buat, ubah draft, hapus draft, kirim ke Operasional */
@Injectable()
export class OrdersService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly audit: AuditService,
  ) {}

  findAll() {
    return this.orders.list();
  }

  async findOne(orderNo: string) {
    return this.orders.toResponse(await this.orders.getOrThrow(orderNo));
  }

  /** Riwayat kejadian order untuk modal Detail Order (Dashboard) */
  async timeline(orderNo: string) {
    const order = await this.orders.getOrThrow(orderNo);
    const { rows, actors } = await this.orders.auditTrail(order);
    return buildOrderTimeline(order, rows, actors);
  }

  async create(body: unknown, user: AuthUser) {
    const fields = omitKeys(
      await validateFlexible(OrderCoreDto, body),
      PROTECTED_ORDER_KEYS,
    );
    assertRkbmVessel(fields.service, fields.vessel);
    const order = await this.orders.create(fields, user.id);
    await this.audit.record(user, 'order.create', 'order', order.orderNo, {
      customer: order.customer,
      service: order.service,
    });
    return this.orders.toResponse(order);
  }

  async update(orderNo: string, body: unknown, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertDraft(order.status, orderNo, 'diubah');
    const changes = omitKeys(
      await validateFlexible(OrderCoreDto, body, { skipMissing: true }),
      PROTECTED_ORDER_KEYS,
    );
    assertRkbmVessel(
      'service' in changes ? changes.service : order.service,
      'vessel' in changes ? changes.vessel : order.vessel,
    );
    const updated = await this.orders.update(order, changes);
    await this.audit.record(user, 'order.update', 'order', orderNo);
    return this.orders.toResponse(updated);
  }

  async remove(orderNo: string, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertDraft(order.status, orderNo, 'dihapus');
    await this.orders.softDelete(order);
    await this.audit.record(user, 'order.delete', 'order', orderNo);
    return null;
  }

  async sendToOperational(orderNo: string, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertDraft(order.status, orderNo, 'dikirim ke Operasional');
    assertRkbmVessel(order.service, order.vessel);
    const updated = await this.orders.update(order, {}, 'Operational');
    await this.audit.record(user, 'order.send_to_ops', 'order', orderNo, {
      from: order.status,
      to: updated.status,
    });
    return this.orders.toResponse(updated);
  }

  private assertDraft(status: string, orderNo: string, action: string) {
    if (status !== DRAFT_STATUS) {
      throw new ConflictException(
        `Order ${orderNo} berstatus "${status}" sehingga tidak dapat ${action}. Hanya order "${DRAFT_STATUS}" yang bisa ${action}.`,
      );
    }
  }
}
