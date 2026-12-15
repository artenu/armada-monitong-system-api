import { ApiProperty } from '@nestjs/swagger';

class RevenueTotalsDto {
  @ApiProperty({
    type: Number,
    example: 433133050,
    description:
      'Nilai jasa job selesai, menurut Tanggal Selesai Aktual (tanpa PPN, PPh 23, PNBP)',
  })
  billed!: number;

  @ApiProperty({
    type: Number,
    example: 433133050,
    description: 'Bagian nilai jasa yang invoicenya sudah Lunas',
  })
  collected!: number;

  @ApiProperty({
    type: Number,
    example: 0,
    description: 'Nilai jasa yang belum Lunas, termasuk job yang belum ditagih',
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
    description: 'Nilai jasa pada periode yang sama tahun lalu',
  })
  previousBilled!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 14,
    description: 'Persen; null bila tahun lalu 0',
  })
  growthPct!: number | null;

  @ApiProperty({
    type: Number,
    example: 1,
    description: 'Job selesai yang belum punya invoice',
  })
  uninvoicedOrderCount!: number;

  @ApiProperty({
    type: Number,
    example: 0,
    description:
      'Job yang nilainya belum bisa dihitung (tarif kontrak / kurs USD belum ada), dihitung Rp 0',
  })
  unpricedOrderCount!: number;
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

  @ApiProperty({ type: Number, example: 2 })
  orderCount!: number;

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
    description: 'Persen dari total nilai jasa periode ini',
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
    description: 'Tahun yang punya job selesai, untuk pilihan filter',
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
