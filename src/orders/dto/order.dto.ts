import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  CANCEL_REASON_CATEGORIES,
  type CancelReasonCategory,
  RETURN_BOTH,
  RETURN_TARGETS,
  type ReturnTarget,
} from '../order-workflow.js';

/** "YYYY-MM-DD" atau "YYYY-MM-DDTHH:mm..." */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}/;
const dateMessage = (label: string) => `${label} harus berformat YYYY-MM-DD`;

/**
 * DTO "inti" order: hanya field yang dicek tipenya.
 * Field lain dari OrderItem frontend tetap diterima dan disimpan (validasi fleksibel).
 */
export class OrderCoreDto {
  @IsString({ message: 'Customer wajib diisi' })
  @MinLength(1, { message: 'Customer wajib diisi' })
  customer!: string;

  @IsString({ message: 'Layanan wajib diisi' })
  @MinLength(1, { message: 'Layanan wajib diisi' })
  service!: string;

  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Tanggal mulai') })
  startDate?: string;

  @IsOptional()
  @IsNumber({}, { message: 'Estimasi tonase harus berupa angka' })
  @Min(0, { message: 'Estimasi tonase tidak boleh negatif' })
  estimatedTonnage?: number;

  @IsOptional()
  @IsString()
  vessel?: string;
}

/** Batas wajar jumlah pasangan armada dalam satu order */
const MAX_FLEET_PAIRS = 100;

/** Identitas satu pasangan Tug Boat + Tongkang, dicocokkan dengan data.fleetPairs tersimpan */
export class FleetRowDto {
  @ApiProperty({ example: 'BG ROYAL 3001' })
  @IsString({ message: 'Nama tongkang harus berupa teks' })
  @MaxLength(200)
  barge!: string;

  @ApiProperty({ example: 'TB ROYAL 1' })
  @IsString({ message: 'Nama tug boat harus berupa teks' })
  @MaxLength(200)
  tugBoat!: string;
}

/** Dokumen Draft Survey Report (DSR) satu pasangan armada */
export class FleetDsrDocDto extends FleetRowDto {
  @ApiPropertyOptional({
    example: '/uploads/3f2b9c1e-6d1a-4c55-9e0b-2a7d8f1c0b11.pdf',
    description:
      'Dokumen Draft Survey Report (DSR) pasangan ini, dari POST /files. Tidak dikirim = dokumen tersimpan dipertahankan; "" = dihapus.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^(\/uploads\/[\w.-]+)?$/, {
    message: 'Dokumen DSR harus berupa berkas hasil unggah (/uploads/...)',
  })
  finalDsrDocUrl?: string;

  @ApiPropertyOptional({ example: 'DSR BG ROYAL 3001.pdf' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  finalDsrDocName?: string;
}

export class FleetFinalDsrDto extends FleetDsrDocDto {
  @ApiPropertyOptional({
    example: 7300.83,
    nullable: true,
    description:
      'Realisasi muatan pasangan ini (MT). Wajib, kecuali layanan RKBM (boleh kosong/null).',
  })
  @IsOptional()
  @IsNumber({}, { message: 'Final DSR tiap armada harus berupa angka' })
  @Min(0, { message: 'Final DSR tiap armada tidak boleh negatif' })
  finalDsr?: number | null;
}

/**
 * Lengkapi dokumen DSR setelah Selesai Muat/Bongkar. Hanya dokumen yang berubah; angka Final DSR
 * terkunci (field lain di baris diabaikan).
 */
export class UpdateDsrDocsDto {
  @ApiProperty({
    type: [FleetDsrDocDto],
    description:
      'SEMUA pasangan, urut sama dengan data.fleetPairs. Baris tanpa field dokumen = tidak diubah.',
  })
  @IsArray({ message: 'Dokumen DSR per armada harus berupa daftar' })
  @ArrayMinSize(1, { message: 'Dokumen DSR per armada tidak boleh kosong' })
  @ArrayMaxSize(MAX_FLEET_PAIRS)
  @ValidateNested({ each: true })
  @Type(() => FleetDsrDocDto)
  fleetPairs!: FleetDsrDocDto[];
}

export class FleetPositionDto extends FleetRowDto {
  @ApiPropertyOptional({
    description: 'Kosong = posisi pasangan ini tidak diubah',
  })
  @IsOptional()
  @IsString({ message: 'Posisi armada harus berupa teks' })
  @MaxLength(300)
  position?: string;

  @ApiPropertyOptional({ example: '2026-12-02T14:30' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Waktu posisi armada') })
  positionUpdatedAt?: string;
}

export class OperationalCoreDto {
  @IsOptional()
  @IsString()
  position?: string;

  /** Tanggal Selesai Aktual; baru boleh diisi setelah dokumen wajib terbit. "" = kosongkan */
  @IsOptional()
  @IsString()
  @Matches(/^$|^\d{4}-\d{2}-\d{2}/, {
    message: dateMessage('Tanggal Selesai Aktual'),
  })
  actualCompleteDate?: string;

  @IsOptional()
  @IsNumber({}, { message: 'Final DSR harus berupa angka' })
  @Min(0, { message: 'Final DSR tidak boleh negatif' })
  finalDsr?: number;

  @IsOptional()
  @IsString()
  status?: string;

  /**
   * Posisi per pasangan Tug Boat + Tongkang (RKBM). Harus berisi SEMUA pasangan, urut sama dengan
   * data.fleetPairs; baris dengan posisi kosong tidak diubah.
   */
  @IsOptional()
  @IsArray({ message: 'Posisi per armada harus berupa daftar' })
  @ArrayMinSize(1, { message: 'Posisi per armada tidak boleh kosong' })
  @ArrayMaxSize(MAX_FLEET_PAIRS)
  @ValidateNested({ each: true })
  @Type(() => FleetPositionDto)
  fleetPositions?: FleetPositionDto[];
}

/**
 * Update lokasi armada dari Dashboard / halaman Tracking Lokasi (bukan dari Update Ops).
 * `position` = posisi order; bila order punya pasangan armada dan `fleetPositions` tidak dikirim,
 * posisi ini diterapkan ke semua pasangan. `fleetPositions` = posisi per pasangan (baris kosong
 * tidak diubah). Minimal salah satu harus berisi posisi.
 */
export class UpdatePositionDto {
  @ApiPropertyOptional({ example: 'Muara Berau Anchorage' })
  @IsOptional()
  @IsString({ message: 'Posisi armada harus berupa teks' })
  @MaxLength(300)
  position?: string;

  @ApiPropertyOptional({
    example: '2026-12-02T14:30',
    description: 'Waktu posisi menurut petugas; kosong = waktu server',
  })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Waktu posisi armada') })
  positionUpdatedAt?: string;

  @ApiPropertyOptional({
    example: 'Sandar, menunggu muat',
    description: 'Keterangan; disimpan di entri riwayat lokasi',
  })
  @IsOptional()
  @IsString({ message: 'Keterangan harus berupa teks' })
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({
    type: [FleetPositionDto],
    description:
      'Posisi per pasangan Tug Boat + Tongkang. Harus berisi SEMUA pasangan, urut sama dengan data.fleetPairs.',
  })
  @IsOptional()
  @IsArray({ message: 'Posisi per armada harus berupa daftar' })
  @ArrayMinSize(1, { message: 'Posisi per armada tidak boleh kosong' })
  @ArrayMaxSize(MAX_FLEET_PAIRS)
  @ValidateNested({ each: true })
  @Type(() => FleetPositionDto)
  fleetPositions?: FleetPositionDto[];
}

export class InvoiceCoreDto {
  @IsString({ message: 'Nomor invoice wajib diisi' })
  @MinLength(1, { message: 'Nomor invoice wajib diisi' })
  invoiceNo!: string;

  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Tanggal invoice') })
  invoiceDate!: string;

  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Jatuh tempo') })
  dueDate!: string;

  @IsNumber({}, { message: 'Total invoice harus berupa angka' })
  @Min(0, { message: 'Total invoice tidak boleh negatif' })
  totalInvoice!: number;
}

/** Konfirmasi Selesai Muat/Bongkar (struktur tetap) */
export class CompleteOperationDto {
  @ApiPropertyOptional({
    example: '2026-11-25',
    deprecated: true,
    description:
      'Cadangan untuk frontend lama. Dipakai hanya bila `actualCompleteDate` (Tanggal Selesai Aktual di Update Ops) belum diisi.',
  })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Tanggal selesai') })
  completeDate?: string;

  @ApiPropertyOptional({
    example: 7500,
    description:
      'Total realisasi (MT). Wajib bila `fleetPairs` tidak dikirim (kecuali RKBM); bila dikirim, total dihitung server.',
  })
  @IsOptional()
  @IsNumber({}, { message: 'Final DSR harus berupa angka' })
  @Min(0, { message: 'Final DSR tidak boleh negatif' })
  finalDsr?: number;

  /** Final DSR per pasangan Tug Boat + Tongkang: SEMUA pasangan, urut sama dengan data.fleetPairs */
  @ApiPropertyOptional({ type: [FleetFinalDsrDto] })
  @IsOptional()
  @IsArray({ message: 'Final DSR per armada harus berupa daftar' })
  @ArrayMinSize(1, { message: 'Final DSR per armada tidak boleh kosong' })
  @ArrayMaxSize(MAX_FLEET_PAIRS)
  @ValidateNested({ each: true })
  @Type(() => FleetFinalDsrDto)
  fleetPairs?: FleetFinalDsrDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBongkar?: boolean;
}

export class MarkReceivedDto {
  @ApiPropertyOptional({ example: '2026-11-25' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Tanggal diterima') })
  receivedDate?: string;
}

export class ConfirmPaymentDto {
  @ApiProperty({ example: '2026-11-25' })
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Tanggal pembayaran') })
  paymentDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  paymentNotes?: string;
}

/** Invoice baru (validasi fleksibel: field lain disimpan di kolom `data`) */
export class InvoiceCreateCoreDto {
  @IsString({ message: 'Nomor invoice wajib diisi' })
  @MinLength(1, { message: 'Nomor invoice wajib diisi' })
  @MaxLength(100, { message: 'Nomor invoice maksimal 100 karakter' })
  invoiceNo!: string;

  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Tanggal invoice') })
  invoiceDate!: string;

  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: dateMessage('Jatuh tempo') })
  dueDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  billTo?: string;

  @IsOptional()
  @IsNumber({}, { message: 'Subtotal harus berupa angka' })
  @Min(0, { message: 'Subtotal tidak boleh negatif' })
  subtotal?: number;

  @IsOptional()
  @IsNumber({}, { message: 'Diskon harus berupa angka' })
  @Min(0, { message: 'Diskon tidak boleh negatif' })
  discount?: number;

  @IsOptional()
  @IsNumber({}, { message: 'PNBP harus berupa angka' })
  @Min(0, { message: 'PNBP tidak boleh negatif' })
  pnbpAmount?: number;
}

/** Estimasi PNBP dari Master Data Tarif PNBP (form Sales / preview) */
export class PnbpQuoteDto {
  @ApiProperty({ example: 'LAYANAN PBM' })
  @IsString({ message: 'Layanan wajib diisi' })
  @MinLength(1, { message: 'Layanan wajib diisi' })
  @MaxLength(200)
  service!: string;

  @ApiPropertyOptional({
    example: 'Domestik',
    description: 'Ekspor / Impor / Domestik',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  activityType?: string;

  @ApiPropertyOptional({ example: 9000, description: 'Tonase (MT)' })
  @IsOptional()
  @IsNumber({}, { message: 'Tonase harus berupa angka' })
  @Min(0, { message: 'Tonase tidak boleh negatif' })
  tonnage?: number;

  @ApiPropertyOptional({ example: 'Muara Berau' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pod?: string;

  @ApiPropertyOptional({ example: 'Jetty CEP' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pol?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  kegiatanLokasi?: string;

  @ApiPropertyOptional({ example: 'PT CEP' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customer?: string;

  @ApiPropertyOptional({ example: 'PT CEP' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  endUser?: string;

  @ApiPropertyOptional({
    example: 'Public',
    description: 'Private = PNBP gratis',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  polJettyType?: string;

  @ApiPropertyOptional({ example: 'Batu Bara' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  shipmentType?: string;
}

export class CancelOrderDto {
  @ApiProperty({
    enum: CANCEL_REASON_CATEGORIES,
    example: 'Dibatalkan customer',
  })
  @IsIn(CANCEL_REASON_CATEGORIES, {
    message: 'Pilih kategori alasan pembatalan',
  })
  category!: CancelReasonCategory;

  @ApiProperty({
    example: 'Customer membatalkan pengiriman karena kapal dialihkan',
  })
  @IsString({ message: 'Keterangan pembatalan wajib diisi' })
  @MinLength(5, { message: 'Keterangan pembatalan minimal 5 karakter' })
  @MaxLength(500, { message: 'Keterangan pembatalan maksimal 500 karakter' })
  reason!: string;
}

/** Finance mengembalikan order yang datanya salah ke tim yang harus memperbaiki */
export class ReturnOrderDto {
  @ApiProperty({
    enum: RETURN_TARGETS,
    example: 'Operasional',
    description:
      'Untuk "Sales & Operasional", Sales memperbaiki dulu lalu order otomatis ke Operasional',
  })
  @IsIn(RETURN_TARGETS, {
    message:
      'Pilih tim yang harus memperbaiki: Operasional, Sales, atau Sales & Operasional',
  })
  target!: ReturnTarget;

  @ApiProperty({
    example: 'Final DSR tidak sama dengan dokumen DSR (7.300 MT)',
  })
  @IsString({ message: 'Alasan pengembalian wajib diisi' })
  @MinLength(5, { message: 'Alasan pengembalian minimal 5 karakter' })
  @MaxLength(500, { message: 'Alasan pengembalian maksimal 500 karakter' })
  reason!: string;

  @ApiPropertyOptional({
    description:
      'Wajib untuk target "Sales & Operasional": yang harus diperbaiki Operasional (`reason` untuk Sales)',
    example: 'Dokumen SOF tertukar dengan order lain',
  })
  @ValidateIf((dto: ReturnOrderDto) => dto.target === RETURN_BOTH)
  @IsString({ message: 'Alasan untuk Operasional wajib diisi' })
  @MinLength(5, { message: 'Alasan untuk Operasional minimal 5 karakter' })
  @MaxLength(500, { message: 'Alasan untuk Operasional maksimal 500 karakter' })
  opsReason?: string;
}

export class CancelInvoiceDto {
  @ApiProperty({ example: 'Salah input nomor invoice' })
  @IsString({ message: 'Alasan pembatalan wajib diisi' })
  @MinLength(3, { message: 'Alasan pembatalan wajib diisi' })
  @MaxLength(500)
  reason!: string;
}
