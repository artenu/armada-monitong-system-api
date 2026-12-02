import { ConflictException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import {
  omitKeys,
  validateFlexible,
  validationException,
} from '../common/validation.js';
import type { CompleteOperationDto } from './dto/order.dto.js';
import { OperationalCoreDto } from './dto/order.dto.js';
import {
  applyFleetFinalDsr,
  applyFleetPositions,
  applyTotalFinalDsr,
  type FleetPositionInput,
  storedFleetPairs,
} from './fleet-pairs.js';
import {
  DRAFT_STATUS,
  isBillingStage,
  mergePositionHistory,
  PROTECTED_ORDER_KEYS,
  resolveCompleteStatus,
  resolveOperationalStatus,
} from './order-workflow.js';
import { OrdersRepository } from './orders.repository.js';
import { missingRequiredDocs } from './required-docs.js';

/** Order tahap Operasional: update lapangan, dokumen trigger finance, selesai muat/bongkar */
@Injectable()
export class OperationalService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly audit: AuditService,
  ) {}

  findAll() {
    return this.orders.list({ status: { not: DRAFT_STATUS } });
  }

  async update(orderNo: string, body: unknown, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertSentToOps(order.status, orderNo);
    const payload = await validateFlexible(OperationalCoreDto, body, {
      skipMissing: true,
    });
    const status = resolveOperationalStatus(order.status, payload.status);
    // Log lokasi disusun server dari data tersimpan; kiriman browser diabaikan.
    // Daftar armada milik Sales: Operasional hanya mengubah posisinya lewat `fleetPositions`.
    const {
      positionHistory: _fromClient,
      fleetPairs: _salesOwned,
      fleetPositions,
      ...changes
    } = omitKeys(payload, PROTECTED_ORDER_KEYS);
    const stored = (order.data ?? {}) as Record<string, unknown>;
    if (status === 'Siap Ditagihkan' && !isBillingStage(order.status)) {
      this.assertRequiredDocs(orderNo, order.service, {
        ...stored,
        ...changes,
      });
    }
    const positionHistory = mergePositionHistory(stored, changes, user.name);
    const fleetPairs =
      fleetPositions === undefined
        ? undefined
        : applyFleetPositions(
            storedFleetPairs(stored),
            fleetPositions as FleetPositionInput[],
            orderNo,
            {
              notes:
                typeof changes.operationalNotes === 'string'
                  ? changes.operationalNotes.trim() || undefined
                  : undefined,
              userName: user.name,
            },
          );
    const updated = await this.orders.update(
      order,
      {
        ...changes,
        ...(positionHistory ? { positionHistory } : {}),
        ...(fleetPairs ? { fleetPairs } : {}),
      },
      status,
    );
    await this.audit.record(
      user,
      'order.operational_update',
      'order',
      orderNo,
      {
        from: order.status,
        to: updated.status,
      },
    );
    return this.orders.toResponse(updated);
  }

  async complete(orderNo: string, dto: CompleteOperationDto, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertSentToOps(order.status, orderNo);
    const stored = (order.data ?? {}) as Record<string, unknown>;
    if (!isBillingStage(order.status)) {
      this.assertRequiredDocs(orderNo, order.service, stored);
    }
    const fleet = this.resolveFinalDsr(orderNo, stored, dto);
    const updated = await this.orders.update(
      order,
      {
        vesselCompleteDate: dto.completeDate,
        ...(dto.isBongkar
          ? { dischargeEndDate: dto.completeDate }
          : { loadingEndDate: dto.completeDate }),
        finalDsr: fleet.finalDsr,
        ...(fleet.fleetPairs ? { fleetPairs: fleet.fleetPairs } : {}),
      },
      resolveCompleteStatus(order.status),
    );
    await this.audit.record(user, 'order.complete', 'order', orderNo, {
      from: order.status,
      to: updated.status,
      finalDsr: fleet.finalDsr,
      ...(dto.fleetPairs
        ? { fleetFinalDsr: dto.fleetPairs.map((p) => p.finalDsr) }
        : {}),
    });
    return this.orders.toResponse(updated);
  }

  /**
   * Final DSR order: dari rincian per pasangan armada bila dikirim (total dihitung server),
   * atau dari total saja (frontend lama / order tanpa pasangan armada).
   */
  private resolveFinalDsr(
    orderNo: string,
    stored: Record<string, unknown>,
    dto: CompleteOperationDto,
  ) {
    const pairs = storedFleetPairs(stored);
    if (dto.fleetPairs) {
      return applyFleetFinalDsr(pairs, dto.fleetPairs, orderNo);
    }
    if (dto.finalDsr === undefined) {
      throw validationException([
        { field: 'finalDsr', message: 'Final DSR wajib diisi' },
      ]);
    }
    return {
      finalDsr: dto.finalDsr,
      fleetPairs: applyTotalFinalDsr(pairs, dto.finalDsr),
    };
  }

  /** Order baru boleh masuk "Siap Ditagihkan" bila dokumen wajib layanannya lengkap */
  private assertRequiredDocs(
    orderNo: string,
    service: string,
    data: Record<string, unknown>,
  ) {
    const missing = missingRequiredDocs(service, data);
    if (missing.length > 0) {
      throw new ConflictException(
        `Order ${orderNo} belum bisa diteruskan ke Finance. Dokumen wajib yang belum diunggah: ${missing.join(', ')}. Unggah lewat "Update Ops" terlebih dahulu.`,
      );
    }
  }

  private assertSentToOps(status: string, orderNo: string) {
    if (status === DRAFT_STATUS) {
      throw new ConflictException(
        `Order ${orderNo} masih "${DRAFT_STATUS}" dan belum dikirim ke tim Operasional.`,
      );
    }
  }
}
