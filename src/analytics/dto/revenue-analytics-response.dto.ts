import { ApiProperty } from '@nestjs/swagger';

class RevenueTotalsDto {
  @ApiProperty({
    type: Number,
    example: 433133050,
    description: 'Ditagih (DPP), menurut tanggal invoice',
  })
  billed!: number;

  @ApiProperty({
    type: Number,
    example: 433133050,
    description: 'Sudah dibayar (DPP), menurut tanggal pembayaran',
  })
  collected!: number;

  @ApiProperty({
    type: Number,
    example: 0,
    description: 'Bagian ditagih yang invoicenya belum Lunas',
  })
  outstanding!: number;

  @ApiProperty({ type: Number, example: 3 })
  invoiceCount!: number;

  @ApiProperty({ type: Number, example: 2 })
  orderCount!: number;
}

export class RevenueSummaryDto extends RevenueTotalsDto {
  @ApiProperty({
    type: Number,
    example: 380000000,
    description: 'Ditagih pada periode yang sama tahun lalu',
  })
  previousBilled!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 14,
    description: 'Persen; null bila tahun lalu 0',
  })
  growthPct!: number | null;

  @ApiProperty({ type: Number, example: 144377683.33 })
  averagePerInvoice!: number;
}

export class RevenueMonthDto {
  @ApiProperty({ type: Number, example: 12, minimum: 1, maximum: 12 })
  month!: number;

  @ApiProperty({ type: Number, example: 461133050 })
  billed!: number;

  @ApiProperty({ type: Number, example: 461133050 })
  collected!: number;

  @ApiProperty({ type: Number, example: 3 })
  invoiceCount!: number;

  @ApiProperty({ type: Number, example: 0 })
  previousYearBilled!: number;
}

export class RevenueGroupDto extends RevenueTotalsDto {
  @ApiProperty({
    type: String,
    example: 'rkbm',
    description:
      'Kunci kelompok (layanan: pbm | rkbm | customs | fender | other)',
  })
  key!: string;

  @ApiProperty({ type: String, example: 'Pengurusan RKBM' })
  label!: string;

  @ApiProperty({
    type: Number,
    example: 93.9,
    description: 'Persen dari total ditagih periode ini',
  })
  sharePct!: number;
}

export class RevenueAnalyticsDto {
  @ApiProperty({ type: Number, example: 2026 })
  year!: number;

  @ApiProperty({ type: Number, nullable: true, example: null })
  month!: number | null;

  @ApiProperty({ type: String, enum: ['IDR'], example: 'IDR' })
  currency!: 'IDR';

  @ApiProperty({
    type: [Number],
    example: [2026],
    description: 'Tahun yang punya invoice, untuk pilihan filter',
  })
  availableYears!: number[];

  @ApiProperty({ type: RevenueSummaryDto })
  summary!: RevenueSummaryDto;

  @ApiProperty({ type: [RevenueMonthDto], description: 'Selalu 12 bulan' })
  monthly!: RevenueMonthDto[];

  @ApiProperty({ type: [RevenueGroupDto] })
  byCustomer!: RevenueGroupDto[];

  @ApiProperty({ type: [RevenueGroupDto] })
  byService!: RevenueGroupDto[];

  @ApiProperty({ type: [RevenueGroupDto] })
  byLocation!: RevenueGroupDto[];
}
