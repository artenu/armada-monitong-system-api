import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { INVOICE_STATUSES } from '../invoice-math.js';
import type { InvoicesService } from '../invoices.service.js';
import type { PnbpLine, PnbpLineKey, PnbpQuote } from '../pnbp.js';
import type { OrderPnbpQuote } from '../pnbp.service.js';

export class InvoiceItemResponseDto {
  @ApiProperty({ type: String, nullable: true, example: '1001' })
  itemCode!: string | null;

  @ApiProperty({ type: String, example: 'Jasa Bongkar Muat' })
  description!: string;

  @ApiProperty({ type: Number, example: 7500 })
  qty!: number;

  @ApiProperty({ type: String, nullable: true, example: 'MT' })
  unit!: string | null;

  @ApiProperty({ type: Number })
  unitPrice!: number;

  @ApiProperty({ type: Number })
  amount!: number;
}

type InvoiceResponse = ReturnType<InvoicesService['toResponse']>;

/** Bagian satu order di sebuah invoice */
export class InvoiceOrderShareDto {
  @ApiProperty({ type: String, example: 'JOB-2026-010' })
  orderNo!: string;

  @ApiProperty({ type: Number, description: 'Nilai jasa, tanpa PPN & PNBP' })
  jasaAmount!: number;

  @ApiProperty({
    type: Number,
    description: 'Bagian PPN (sisa pembulatan di order terakhir)',
  })
  ppnAmount!: number;

  @ApiProperty({ type: Number })
  pnbpAmount!: number;

  @ApiProperty({ type: Number, description: 'jasa + PPN + PNBP' })
  grandTotal!: number;
}

/** Field tambahan dari form invoice ikut dikembalikan apa adanya */
export class InvoiceResponseDto implements InvoiceResponse {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, example: '040/29062026/PTB/GSB' })
  invoiceNo!: string;

  @ApiProperty({ type: String, example: 'JOB-2026-010' })
  orderNo!: string;

  @ApiProperty({
    type: String,
    description: 'Pihak yang ditagih',
    example: 'PT AMP',
  })
  billTo!: string;

  @ApiProperty({ type: String, enum: INVOICE_STATUSES, example: 'Terkirim' })
  status!: string;

  @ApiProperty({ type: String, format: 'date' })
  invoiceDate!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dueDate!: string | null;

  @ApiProperty({ type: String, example: 'IDR' })
  currency!: string;

  @ApiProperty({ type: [InvoiceItemResponseDto] })
  items!: InvoiceItemResponseDto[];

  @ApiProperty({ type: Number })
  subtotal!: number;

  @ApiProperty({ type: Number })
  discount!: number;

  @ApiProperty({ type: Number, example: 11 })
  ppnRate!: number;

  @ApiProperty({ type: Number })
  ppnAmount!: number;

  @ApiProperty({
    type: Boolean,
    description: 'Hanya true pada invoice sebelum 15 Des 2026',
  })
  includePph23!: boolean;

  @ApiProperty({
    type: Number,
    description:
      'Potongan pada invoice sebelum 15 Des 2026; invoice baru selalu 0',
  })
  pph23Amount!: number;

  @ApiProperty({
    type: Number,
    description: 'subtotal - diskon + PPN (invoice lama: dikurangi PPh 23)',
  })
  totalJasa!: number;

  @ApiProperty({ type: Number })
  pnbpAmount!: number;

  @ApiProperty({ type: Number, description: 'totalJasa + PNBP' })
  grandTotal!: number;

  @ApiProperty({
    type: Boolean,
    description: 'true = invoice gabungan beberapa order',
  })
  combined!: boolean;

  @ApiProperty({
    type: [InvoiceOrderShareDto],
    description: 'Order yang ditagih invoice ini; order pertama = orderNo',
  })
  orders!: InvoiceOrderShareDto[];

  @ApiProperty({ type: String, format: 'date', nullable: true })
  sentDate!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  receivedDate!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  paymentDate!: string | null;

  @ApiProperty({ type: String, nullable: true })
  paymentNotes!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  cancelReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiPropertyOptional({ type: String })
  invoiceDocUrl?: string;

  @ApiPropertyOptional({ type: String })
  invoiceDocName?: string;
}

export class CombinableOrderDto {
  @ApiProperty({ type: String, example: 'JOB-2026-010' })
  orderNo!: string;

  @ApiProperty({ type: String, example: 'Siap Ditagihkan' })
  status!: string;

  @ApiProperty({ type: String, example: 'PT AMP' })
  customer!: string;

  @ApiProperty({ type: String, nullable: true, example: 'MV. HABCO SIRIUS' })
  vessel!: string | null;

  @ApiProperty({ type: String })
  service!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Muat' })
  rkbmType!: string | null;
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Tanggal Pekerjaan; invoice gabungan hanya untuk tanggal yang sama',
  })
  startDate!: string | null;

  @ApiProperty({
    type: String,
    example:
      'Jasa Pengurusan RKBM Muat TB. SVS STAR 3 / BG. SVS 302 (JOB-2026-010)',
    description: 'Deskripsi baris di invoice gabungan',
  })
  description!: string;

  @ApiProperty({
    type: Number,
    description: 'Final DSR, atau estimasi tonase bila kosong',
  })
  tonnage!: number;

  @ApiProperty({
    type: Number,
    description: 'Nilai jasa dari tarif kontrak, tanpa PPN & PNBP',
  })
  jasaAmount!: number;

  @ApiProperty({
    type: Boolean,
    description:
      'false = tarif kontrak tidak ditemukan; order ini tidak bisa ditagih',
  })
  priced!: boolean;

  @ApiProperty({
    type: Number,
    description: 'PNBP order ini dari Master Tarif PNBP',
  })
  pnbpAmount!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'No. invoice yang sudah memuat PNBP order ini',
  })
  pnbpBilledIn!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  actualCompleteDate!: string | null;
}

export class CombinableOrdersDto {
  @ApiProperty({ type: String, example: 'JOB-2026-010' })
  orderNo!: string;

  @ApiProperty({
    type: Boolean,
    description:
      'true = ada minimal 2 order (termasuk order ini) yang bisa digabung',
  })
  eligible!: boolean;

  @ApiPropertyOptional({
    type: String,
    description: 'Alasan bila tidak bisa digabung',
  })
  reason?: string;

  @ApiProperty({
    type: [CombinableOrderDto],
    description: 'Order ini (urutan pertama) dan order lain yang bisa digabung',
  })
  orders!: CombinableOrderDto[];
}

export class InvoiceNumberUsageDto {
  @ApiProperty({ type: String, format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ type: String, example: 'JOB-2026-010' })
  orderNo!: string;
}

export class InvoiceNumberCheckDto {
  @ApiProperty({ type: Boolean })
  available!: boolean;

  @ApiProperty({ type: String, example: 'Nomor invoice tersedia' })
  message!: string;

  @ApiPropertyOptional({
    type: InvoiceNumberUsageDto,
    description: 'Hanya ada bila nomor sudah dipakai',
  })
  usedBy?: InvoiceNumberUsageDto;
}

const PNBP_LINE_KEYS: PnbpLineKey[] = ['barang', 'jasaPbm', 'alatBerat'];

export class PnbpLineDto implements PnbpLine {
  @ApiProperty({ type: String, enum: PNBP_LINE_KEYS })
  key!: PnbpLineKey;

  @ApiProperty({ type: String })
  label!: string;

  @ApiProperty({ type: Number })
  ratePerTon!: number;

  @ApiProperty({ type: Number })
  tonnage!: number;

  @ApiProperty({ type: Number })
  amount!: number;

  @ApiPropertyOptional({
    type: String,
    description: 'Keterangan tarif untuk baris yang tidak dihitung per MT',
  })
  rateLabel?: string;
}

export class PnbpQuoteResponseDto implements PnbpQuote {
  @ApiProperty({
    type: Boolean,
    description: 'false = layanan ini tidak dikenai PNBP',
  })
  applicable!: boolean;

  @ApiProperty({ type: Boolean })
  free!: boolean;

  @ApiPropertyOptional({ type: String, enum: ['Jetty Private', 'BUP (PTB)'] })
  freeReason?: 'Jetty Private' | 'BUP (PTB)';

  @ApiPropertyOptional({ type: String })
  freeJetty?: string;

  @ApiProperty({
    type: Boolean,
    description: 'false = lokasi belum terdaftar di Master PNBP (total 0)',
  })
  hasMasterRate!: boolean;

  @ApiProperty({ type: String, example: 'Muara Berau' })
  portName!: string;

  @ApiProperty({ type: String, enum: ['Ekspor/Impor', 'Domestik'] })
  activity!: 'Ekspor/Impor' | 'Domestik';

  @ApiProperty({ type: Number, example: 7500 })
  tonnage!: number;

  @ApiProperty({ type: [PnbpLineDto] })
  lines!: PnbpLineDto[];

  @ApiProperty({ type: Number })
  total!: number;
}

export class PnbpBilledInDto {
  @ApiProperty({ type: String, format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ type: String })
  invoiceNo!: string;

  @ApiProperty({ type: Number })
  amount!: number;
}

export class OrderPnbpResponseDto
  extends PnbpQuoteResponseDto
  implements OrderPnbpQuote
{
  @ApiProperty({
    type: PnbpBilledInDto,
    nullable: true,
    description: 'Invoice aktif yang sudah memuat PNBP order ini',
  })
  billedIn!: PnbpBilledInDto | null;
}
