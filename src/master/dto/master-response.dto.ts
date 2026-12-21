import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ActiveStatus } from '../../generated/prisma/client.js';
import { MASTER_RESOURCES, type MasterResource } from '../master.constants.js';

export class MasterItemResponseDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ type: String, example: 'CUST-001' })
  kode!: string;

  @ApiProperty({ type: String, example: 'PT AMP' })
  nama!: string;

  @ApiProperty({ enum: ActiveStatus, example: 'Aktif' })
  status!: ActiveStatus;

  @ApiPropertyOptional({ type: String, description: 'Keterangan tambahan' })
  subDetail?: string;

  @ApiPropertyOptional({ type: String, description: 'Khusus customer' })
  namaLengkap?: string;

  @ApiPropertyOptional({ type: String, description: 'Khusus customer' })
  alamat?: string;

  @ApiPropertyOptional({ type: String, description: 'Khusus customer' })
  picName?: string;

  @ApiPropertyOptional({ type: String, description: 'Khusus customer' })
  kontak?: string;

  @ApiPropertyOptional({ type: String, description: 'Khusus customer' })
  npwpDocName?: string;

  @ApiPropertyOptional({ type: String, description: 'Khusus customer' })
  npwpDocUrl?: string;
}

/** Semua jenis master sekaligus; nama field = nilai `resource` di /master/{resource} */
export class MasterResourcesDto {
  static readonly resources = Object.keys(MASTER_RESOURCES) as MasterResource[];
}
for (const resource of MasterResourcesDto.resources) {
  ApiProperty({ type: [MasterItemResponseDto] })(
    MasterResourcesDto.prototype,
    resource,
  );
}

export class ContractLocationRateResponseDto {
  @ApiProperty({ type: String, example: 'Muara Berau' })
  location!: string;

  @ApiPropertyOptional({ type: String, enum: ['IDR', 'USD'] })
  currency?: string;
}

/** Tarif lain dari form Master Data ikut dikembalikan apa adanya */
export class ContractRateResponseDto {
  @ApiProperty({ type: String, example: 'RATE-001' })
  id!: string;

  @ApiProperty({ type: String, example: 'PT AMP' })
  customerName!: string;

  @ApiProperty({ enum: ActiveStatus, example: 'Aktif' })
  status!: ActiveStatus;

  @ApiPropertyOptional({ type: String, example: 'CUST-001' })
  customerId?: string;

  @ApiPropertyOptional({ type: String })
  endCustomer?: string;

  @ApiPropertyOptional({ type: String, example: 'LAYANAN PBM' })
  service?: string;

  @ApiPropertyOptional({ type: String })
  location?: string;

  @ApiPropertyOptional({ type: String })
  contractNo?: string;

  @ApiPropertyOptional({ type: String })
  startDate?: string;

  @ApiPropertyOptional({ type: String })
  endDate?: string;

  @ApiPropertyOptional({ type: Boolean })
  isPermanent?: boolean;

  @ApiPropertyOptional({ type: String, enum: ['IDR', 'USD'] })
  currency?: string;

  @ApiPropertyOptional({ type: Number })
  usdExchangeRate?: number;

  @ApiPropertyOptional({ type: String, example: '/MT' })
  chargeUnit?: string;

  @ApiPropertyOptional({ type: Number })
  pbmRatePerTon?: number;

  @ApiPropertyOptional({ type: Number })
  rkbmMuatPerTon?: number;

  @ApiPropertyOptional({ type: Number })
  rkbmBongkarFee?: number;

  @ApiPropertyOptional({ type: Number })
  kepabeananFee?: number;

  @ApiPropertyOptional({ type: Number })
  cooFee?: number;

  @ApiPropertyOptional({ type: Number })
  fenderFee?: number;

  @ApiPropertyOptional({ type: Number })
  mooringFee?: number;

  @ApiPropertyOptional({ type: [ContractLocationRateResponseDto] })
  locationRates?: ContractLocationRateResponseDto[];

  @ApiPropertyOptional({ type: String })
  notes?: string;
}

export class AlatBeratTierResponseDto {
  @ApiProperty({ type: Number, example: 10000 })
  minTon!: number;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 29999 })
  maxTon?: number | null;

  @ApiProperty({ type: Number, example: 154500000 })
  hargaSewa!: number;
}

export class PnbpRateResponseDto {
  @ApiProperty({ type: String, example: 'PNBP-001' })
  id!: string;

  @ApiProperty({ type: String, example: 'Muara Berau' })
  portName!: string;

  @ApiProperty({ enum: ActiveStatus, example: 'Aktif' })
  status!: ActiveStatus;

  @ApiPropertyOptional({ type: Number })
  barangEksporPerTon?: number;

  @ApiPropertyOptional({ type: Number })
  barangDomestikPerTon?: number;

  @ApiPropertyOptional({ type: Number, example: 62.31 })
  pbmPerTon?: number;

  /** RKBM: tarif PNBP Jasa PBM Muatan per MT; kosong = pakai pbmPerTon */
  @ApiPropertyOptional({ type: Number, example: 62.31 })
  rkbmPbmPerTon?: number;

  @ApiPropertyOptional({ type: Number, example: 20 })
  alatBeratPercent?: number;

  @ApiPropertyOptional({ type: [AlatBeratTierResponseDto] })
  alatBeratTiers?: AlatBeratTierResponseDto[];

  @ApiPropertyOptional({ type: String })
  skRef?: string;

  @ApiPropertyOptional({ type: String })
  docName?: string;

  @ApiPropertyOptional({ type: String })
  docUrl?: string;

  @ApiPropertyOptional({ type: String })
  notes?: string;
}
