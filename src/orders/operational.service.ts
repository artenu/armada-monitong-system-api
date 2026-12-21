import { ConflictException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import {
  omitKeys,
  validateFlexible,
  validationException,
} from '../common/validation.js';
import type {
  CancelOrderDto,
  CompleteOperationDto,
  UpdateDsrDocsDto,
  UpdatePositionDto,
} from './dto/order.dto.js';
import { OperationalCoreDto } from './dto/order.dto.js';
import {
  applyFleetDsrDocs,
  applyFleetFinalDsr,
  applyFleetPositions,
  applyTotalFinalDsr,
  type FleetPair,
  type FleetPositionInput,
  orderFleetPairs,
  storedFleetPairs,
} from './fleet-pairs.js';
import {
  CANCELLED_STATUS,
  DRAFT_STATUS,
  isBillingStage,
  isCancellable,
  isCancelled,
  isRevision,
  mergePositionHistory,
  PROTECTED_ORDER_KEYS,
  resolveCompleteStatus,
  resolveOperationalStatus,
} from './order-workflow.js';
import {
  actualCompleteDateOf,
  assertNotBeforeCommenced,
  requireCompletionDate,
  resolveActualDateChange,
} from './operation-dates.js';
import { assertRevisionTarget, CLEARED_REVISION } from './order-revision.js';
import { OrdersRepository } from './orders.repository.js';
import { missingRequiredDocs, serviceKind } from './required-docs.js';

const textOf = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/**
 * Keputusan PO 2 Des 2026: lokasi armada tidak diubah dari Update Ops (Job Operational), tetapi dari
 * Dashboard / Tracking Lokasi. Update Ops lama selalu mengirim ulang posisi tersimpan, jadi posisi yang
 * sama diabaikan; posisi yang berbeda ditolak agar perubahan tidak hilang diam-diam.
 */
const assertPositionUnchanged = (
  stored: Record<string, unknown>,
  position: unknown,
  fleetPositions: FleetPositionInput[] | undefined,
) => {
  const sent = textOf(position);
  const orderMoved = sent !== undefined && sent !== textOf(stored.position);
  const pairs = orderFleetPairs(stored);
  const pairMoved = (fleetPositions ?? []).some((row, i) => {
    const p = textOf(row.position);
    return p !== undefined && p !== textOf(pairs[i]?.position);
  });
  if (orderMoved || pairMoved) {
    throw validationException([
      {
        field: orderMoved ? 'position' : 'fleetPositions',
        message:
          'Lokasi armada tidak diubah dari Update Ops. Update lokasi lewat Dashboard atau halaman Tracking Lokasi.',
      },
    ]);
  }
};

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
    // Lokasi armada hanya diubah lewat updatePosition (Dashboard / Tracking Lokasi).
    // Daftar armada milik Sales. Riwayat lokasi disusun server; kiriman browser diabaikan.
    const {
      positionHistory: _fromClient,
      fleetPairs: _salesOwned,
      position,
      positionUpdatedAt: _positionTime,
      fleetPositions,
      // Penanda job selesai: hanya diisi server. Ops mengisi actualCompleteDate
      vesselCompleteDate: _serverOwned,
      ...changes
    } = omitKeys(payload, PROTECTED_ORDER_KEYS);
    const stored = (order.data ?? {}) as Record<string, unknown>;
    if ('commencedDate' in changes || 'completedDate' in changes) {
      const merged = { ...stored, ...changes };
      assertNotBeforeCommenced(
        order.service,
        merged.commencedDate,
        merged.completedDate,
        'completedDate',
        'Tanggal Completed',
      );
    }
    assertPositionUnchanged(
      stored,
      position,
      fleetPositions as FleetPositionInput[] | undefined,
    );
    if (status === 'Siap Ditagihkan' && !isBillingStage(order.status)) {
      this.assertRequiredDocs(orderNo, order.service, {
        ...stored,
        ...changes,
      });
    }
    const completionSync = resolveActualDateChange(
      order.service,
      stored,
      changes,
    );
    const previousDate = actualCompleteDateOf(stored) ?? null;
    const nextDate = completionSync.actualCompleteDate;
    const updated = await this.orders.update(
      order,
      { ...changes, ...completionSync },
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
        ...(nextDate !== undefined && nextDate !== previousDate
          ? { completeDate: { from: previousDate, to: nextDate } }
          : {}),
      },
    );
    return this.orders.toResponse(updated);
  }

  /**
   * Update lokasi armada dari Dashboard / halaman Tracking Lokasi. Status order tidak berubah.
   * `position` tanpa `fleetPositions` pada order berpasangan = diterapkan ke semua pasangan.
   */
  async updatePosition(
    orderNo: string,
    dto: UpdatePositionDto,
    user: AuthUser,
  ) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertSentToOps(order.status, orderNo);
    if (isBillingStage(order.status) || isRevision(order.status)) {
      throw new ConflictException(
        `Order ${orderNo} sudah masuk tahap penagihan ("${order.status}"). Lokasi armada tidak bisa diubah lagi.`,
      );
    }
    const position = textOf(dto.position);
    const rows = dto.fleetPositions;
    if (!position && !rows?.some((r) => textOf(r.position))) {
      throw validationException([
        { field: 'position', message: 'Posisi armada wajib diisi' },
      ]);
    }
    const stored = (order.data ?? {}) as Record<string, unknown>;
    const notes = textOf(dto.notes);
    const now = new Date();
    const positionHistory = position
      ? mergePositionHistory(
          stored,
          {
            position,
            positionUpdatedAt: dto.positionUpdatedAt,
            operationalNotes: notes,
          },
          user.name,
          now,
        )
      : undefined;
    // Rincian per pasangan dari klien: order lama tanpa fleetPairs memakai pasangan dari teks
    // tongkang / tug boat (sama dengan frontend). Posisi seragam hanya mengisi pasangan tersimpan.
    const pairs = rows ? orderFleetPairs(stored) : storedFleetPairs(stored);
    const fleetRows: FleetPositionInput[] | undefined =
      rows ??
      (position && pairs.length > 0
        ? pairs.map((p) => ({
            barge: p.barge,
            tugBoat: p.tugBoat,
            position,
            positionUpdatedAt: dto.positionUpdatedAt,
          }))
        : undefined);
    const fleetPairs = fleetRows
      ? applyFleetPositions(pairs, fleetRows, orderNo, {
          notes,
          userName: user.name,
          now,
        })
      : undefined;
    const updated = await this.orders.update(order, {
      ...(position && positionHistory
        ? {
            position,
            positionUpdatedAt: positionHistory.at(-1)?.timestamp,
            positionHistory,
          }
        : {}),
      ...(fleetPairs ? { fleetPairs } : {}),
    });
    await this.audit.record(user, 'order.position_update', 'order', orderNo, {
      ...(position ? { position } : {}),
      ...(notes ? { notes } : {}),
      ...(fleetRows
        ? { fleetPositions: fleetRows.map((r) => textOf(r.position) ?? null) }
        : {}),
    });
    return this.orders.toResponse(updated);
  }

  /**
   * Lengkapi dokumen DSR per pasangan setelah Selesai Muat/Bongkar (dokumen dari surveyor sering
   * datang belakangan). Angka Final DSR dan status order tidak berubah.
   */
  async updateDsrDocs(orderNo: string, dto: UpdateDsrDocsDto, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertSentToOps(order.status, orderNo);
    const stored = (order.data ?? {}) as Record<string, unknown>;
    if (!textOf(stored.vesselCompleteDate)) {
      throw new ConflictException(
        `Order ${orderNo} belum Selesai Muat/Bongkar. Unggah dokumen DSR lewat modal Selesai Muat.`,
      );
    }
    const fleetPairs = applyFleetDsrDocs(
      orderFleetPairs(stored),
      dto.fleetPairs,
      orderNo,
    );
    const updated = await this.orders.update(order, { fleetPairs });
    await this.audit.record(user, 'order.dsr_docs_update', 'order', orderNo, {
      dsrDocs: fleetPairs.map((p) => p.finalDsrDocName ?? null),
    });
    return this.orders.toResponse(updated);
  }

  /** Selesai Muat/Bongkar; juga dipakai Operasional untuk menyelesaikan revisi dari Finance */
  async complete(orderNo: string, dto: CompleteOperationDto, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertSentToOps(order.status, orderNo);
    const revising = isRevision(order.status);
    assertRevisionTarget(order, 'Operasional');
    const stored = (order.data ?? {}) as Record<string, unknown>;
    if (!isBillingStage(order.status)) {
      this.assertRequiredDocs(orderNo, order.service, stored);
    }
    // Tanggal Selesai Aktual dari Update Ops; `completeDate` hanya cadangan untuk frontend lama
    const completeDate = requireCompletionDate(stored, dto.completeDate);
    assertNotBeforeCommenced(
      order.service,
      stored.commencedDate,
      completeDate,
      'completeDate',
      'Tanggal selesai',
    );
    const fleet = this.resolveFinalDsr(
      orderNo,
      stored,
      dto,
      serviceKind(order.service) === 'rkbm',
    );
    const updated = await this.orders.update(
      order,
      {
        actualCompleteDate: completeDate,
        vesselCompleteDate: completeDate,
        ...(dto.isBongkar
          ? { dischargeEndDate: completeDate }
          : { loadingEndDate: completeDate }),
        // RKBM tanpa Final DSR: kosongkan, PNBP & tagihan memakai estimasi tonase
        finalDsr: fleet.finalDsr ?? null,
        ...(fleet.fleetPairs ? { fleetPairs: fleet.fleetPairs } : {}),
        ...(revising ? CLEARED_REVISION : {}),
      },
      resolveCompleteStatus(order.status),
    );
    await this.audit.record(user, 'order.complete', 'order', orderNo, {
      from: order.status,
      to: updated.status,
      completeDate,
      finalDsr: fleet.finalDsr ?? null,
      ...(revising ? { revision: true } : {}),
      ...(dto.fleetPairs
        ? { fleetFinalDsr: dto.fleetPairs.map((p) => p.finalDsr ?? null) }
        : {}),
    });
    return this.orders.toResponse(updated);
  }

  /**
   * Batalkan order dari Operasional (soft cancel). Data order, dokumen, dan riwayat tetap
   * tersimpan; status menjadi "Dibatalkan" dan order tidak bisa diproses lagi.
   * Hanya sebelum tahap Finance (Operational / Proses Muat / Selesai Muat) atau saat dikembalikan
   * Finance (Perlu Revisi).
   */
  async cancel(orderNo: string, dto: CancelOrderDto, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertSentToOps(order.status, orderNo);
    if (!isCancellable(order.status)) {
      throw new ConflictException(
        `Order ${orderNo} berstatus "${order.status}" sudah masuk tahap Finance sehingga tidak bisa dibatalkan dari Operasional. Hubungi tim Finance.`,
      );
    }
    const reason = dto.reason.trim();
    if (reason.length < 5) {
      throw validationException([
        {
          field: 'reason',
          message: 'Keterangan pembatalan minimal 5 karakter',
        },
      ]);
    }
    const updated = await this.orders.update(
      order,
      {
        cancelledAt: new Date().toISOString(),
        cancelledBy: user.name,
        cancelReasonCategory: dto.category,
        cancelReason: reason,
        cancelledFromStatus: order.status,
        ...CLEARED_REVISION,
      },
      CANCELLED_STATUS,
    );
    await this.audit.record(user, 'order.cancel', 'order', orderNo, {
      from: order.status,
      to: updated.status,
      category: dto.category,
      reason,
    });
    return this.orders.toResponse(updated);
  }

  /**
   * Final DSR order: dari rincian per pasangan armada bila dikirim (total dihitung server),
   * atau dari total saja (frontend lama / order tanpa pasangan armada).
   * RKBM (`optional`): Final DSR boleh kosong.
   */
  private resolveFinalDsr(
    orderNo: string,
    stored: Record<string, unknown>,
    dto: CompleteOperationDto,
    optional: boolean,
  ): { finalDsr: number | undefined; fleetPairs?: FleetPair[] } {
    if (dto.fleetPairs) {
      return applyFleetFinalDsr(
        orderFleetPairs(stored),
        dto.fleetPairs,
        orderNo,
        { optional },
      );
    }
    const pairs = storedFleetPairs(stored);
    if (dto.finalDsr === undefined || dto.finalDsr === null) {
      if (optional) {
        return { finalDsr: undefined };
      }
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
    if (isCancelled(status)) {
      throw new ConflictException(
        `Order ${orderNo} sudah dibatalkan sehingga tidak bisa diproses lagi.`,
      );
    }
    if (status === DRAFT_STATUS) {
      throw new ConflictException(
        `Order ${orderNo} masih "${DRAFT_STATUS}" dan belum dikirim ke tim Operasional.`,
      );
    }
  }
}
