import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class RevenueQueryDto {
  @ApiPropertyOptional({
    example: 2026,
    description: 'Tahun rekap; kosong = tahun berjalan',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Tahun harus berupa angka' })
  @Min(2000, { message: 'Tahun tidak valid' })
  @Max(2100, { message: 'Tahun tidak valid' })
  year?: number;

  @ApiPropertyOptional({
    example: 12,
    description:
      'Bulan 1-12. Kosong = setahun. Grafik bulanan tetap setahun penuh',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Bulan harus berupa angka 1-12' })
  @Min(1, { message: 'Bulan harus berupa angka 1-12' })
  @Max(12, { message: 'Bulan harus berupa angka 1-12' })
  month?: number;
}
