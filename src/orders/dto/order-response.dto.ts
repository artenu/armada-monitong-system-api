import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { FleetPair } from '../fleet-pairs.js';
import { INVOICE_STATUSES, type InvoiceStatus } from '../invoice-math.js';
import type { OrderTimelineEntry } from '../order-timeline.js';
import {
  CANCEL_REASON_CATEGORIES,
  ORDER_STATUSES,
  type PositionHistoryEntry,
} from '../order-workflow.js';
import type { OrderItemResponse } from '../orders.repository.js';

export class PositionHistoryDto implements PositionHistoryEntry {
  @ApiProperty({ type: String, example: 'Muara Berau' })
  position!: string;

  @ApiProperty({ type: String, example: '2026-12-10T09:30' })
  timestamp!: string;

  @ApiPropertyOptional({ type: String })
  notes?: string;

  @ApiPropertyOptional({ type: String })
  updatedBy?: string;
}

export class FleetPairResponseDto implements FleetPair {
  [key: string]: unknown;

  @ApiProperty({ type: String, example: 'TB. HARMONY XIX' })
  tugBoat!: string;

  @ApiProperty({ type: String, example: 'BG. LINTAS SAMUDERA 139' })
  barge!: string;

  @ApiPropertyOptional({
    type: Number,
    description: 'Estimasi tonase dari Sales (MT)',
    example: 7500,
  })
  tonnage?: number;

  @ApiPropertyOptional({
    type: Number,
    description: 'Realisasi muatan (MT)',
    example: 7300.83,
  })
  finalDsr?: number;

  @ApiPropertyOptional({ type: String })
  finalDsrDocName?: string;

  @ApiPropertyOptional({ type: String })
  finalDsrDocUrl?: string;

  @ApiPropertyOptional({ type: String })
  position?: string;

  @ApiPropertyOptional({ type: String })
  positionUpdatedAt?: string;

  @ApiPropertyOptional({ type: [PositionHistoryDto] })
  positionHistory?: PositionHistoryDto[];
}

/** Ringkasan invoice yang disimpan di order */
export class OrderInvoiceSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, example: '040/29062026/PTB/GSB' })
  invoiceNo!: string;

  @ApiProperty({ type: String, example: 'PT AMP' })
  billTo!: string;

  @ApiProperty({ type: String, enum: INVOICE_STATUSES })
  status!: InvoiceStatus;

  @ApiProperty({ type: String, format: 'date' })
  invoiceDate!: string;

  @ApiProperty({ type: Number })
  grandTotal!: number;

  @ApiPropertyOptional({
    type: Number,
    description:
      'PNBP order ini di invoice tersebut. Tidak ada di ringkasan invoice lama',
  })
  pnbpAmount?: number;

  @ApiPropertyOptional({
    type: Number,
    description:
      'Bagian order ini (jasa + PPN + PNBP). Invoice biasa = grandTotal; invoice gabungan = sebagian',
  })
  orderTotal?: number;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Invoice gabungan beberapa order (RKBM/Kepabeanan, kapal sama)',
  })
  combined?: boolean;

  @ApiPropertyOptional({
    type: [String],
    example: ['JOB-2026-010', 'JOB-2026-011'],
  })
  orderNos?: string[];

  @ApiPropertyOptional({ type: String })
  invoiceDocUrl?: string;

  @ApiPropertyOptional({ type: String })
  invoiceDocName?: string;
}

/**
 * Field utama order. Field lain yang dikirim form (dokumen, rincian tarif, dan lainnya) ikut
 * dikembalikan apa adanya, jadi daftar ini bukan daftar lengkap.
 */
export class OrderResponseDto implements OrderItemResponse {
  [key: string]: unknown;

  @ApiProperty({
    type: String,
    description: 'Nomor job',
    example: 'JOB-2026-010',
  })
  id!: string;

  @ApiProperty({ type: String, enum: ORDER_STATUSES, example: 'Operational' })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: String, example: 'PT AMP' })
  customer!: string;

  @ApiProperty({ type: String, example: 'LAYANAN PBM' })
  service!: string;

  @ApiPropertyOptional({ type: String })
  endUser?: string;

  @ApiPropertyOptional({ type: String, description: 'Mother vessel' })
  vessel?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Tanggal pekerjaan',
    example: '2026-12-12',
  })
  startDate?: string;

  @ApiPropertyOptional({ type: Number, example: 7500 })
  estimatedTonnage?: number;

  @ApiPropertyOptional({ type: String })
  activityType?: string;

  @ApiPropertyOptional({ type: String, example: 'Muat' })
  rkbmType?: string;

  @ApiPropertyOptional({ type: String, example: 'Tongkang' })
  customsTransportMode?: string;

  @ApiPropertyOptional({ type: String })
  pol?: string;

  @ApiPropertyOptional({ type: String })
  pod?: string;

  @ApiPropertyOptional({ type: String })
  kegiatanLokasi?: string;

  @ApiPropertyOptional({ type: String })
  tugBoat?: string;

  @ApiPropertyOptional({ type: String })
  bargeNomination?: string;

  @ApiPropertyOptional({ type: [FleetPairResponseDto] })
  fleetPairs?: FleetPairResponseDto[];

  @ApiPropertyOptional({ type: String, example: 'Contract' })
  rateType?: string;

  @ApiPropertyOptional({ type: String })
  contractNo?: string;

  @ApiPropertyOptional({ type: String })
  chargeUnit?: string;

  @ApiPropertyOptional({ type: String })
  position?: string;

  @ApiPropertyOptional({ type: String })
  positionUpdatedAt?: string;

  @ApiPropertyOptional({ type: [PositionHistoryDto] })
  positionHistory?: PositionHistoryDto[];

  @ApiPropertyOptional({ type: String })
  commencedDate?: string;

  @ApiPropertyOptional({ type: String })
  completedDate?: string;

  @ApiPropertyOptional({ type: String })
  operationalNotes?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Diisi saat Selesai Muat/Bongkar',
  })
  vesselCompleteDate?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Tanggal Selesai Aktual, diisi Operasional di Update Ops setelah dokumen wajib terbit',
  })
  actualCompleteDate?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Total realisasi (MT); null = RKBM selesai tanpa Final DSR',
  })
  finalDsr?: number | null;

  @ApiPropertyOptional({
    type: [OrderInvoiceSummaryDto],
    description: 'Semua invoice order, termasuk yang dibatalkan',
  })
  invoices?: OrderInvoiceSummaryDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Nomor invoice aktif, dipisah koma',
  })
  invoiceNo?: string | null;

  @ApiPropertyOptional({ type: Number })
  totalInvoice?: number;

  @ApiPropertyOptional({ type: Number })
  totalPnbpReimbursement?: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  sentDate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  receivedDate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  paymentDate?: string | null;

  @ApiPropertyOptional({ type: String })
  paymentNotes?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  cancelledAt?: string;

  @ApiPropertyOptional({ type: String })
  cancelledBy?: string;

  @ApiPropertyOptional({ type: String, enum: CANCEL_REASON_CATEGORIES })
  cancelReasonCategory?: string;

  @ApiPropertyOptional({ type: String })
  cancelReason?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Status sebelum dibatalkan',
  })
  cancelledFromStatus?: string;
}

export class OrderTimelineEntryDto implements OrderTimelineEntry {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ type: String, example: 'order.send_to_ops' })
  action!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, example: 'Dikirim ke Operasional' })
  title!: string;

  @ApiPropertyOptional({ type: String })
  note?: string;

  @ApiPropertyOptional({ type: String, description: 'Nama pelaku' })
  actor?: string;

  @ApiPropertyOptional({ type: String, description: 'Divisi pelaku' })
  division?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Status baru, bila kejadian ini mengubah status',
  })
  status?: string;
}
