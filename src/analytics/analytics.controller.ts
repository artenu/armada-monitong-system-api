import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators.js';
import { ApiData } from '../common/api-response.js';
import { AnalyticsService } from './analytics.service.js';
import { RevenueAnalyticsDto } from './dto/revenue-analytics-response.dto.js';
import { RevenueQueryDto } from './dto/revenue-query.dto.js';

/** Dashboard analitik pendapatan (Finance, Admin, Direktur) */
@ApiTags('Analytics')
@ApiBearerAuth()
@Roles('finance')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  /**
   * Rekap nilai jasa job selesai per bulan/tahun, customer, layanan, dan lokasi
   *
   * @remarks Berbasis job Operasional: job masuk begitu selesai (Siap Ditagihkan s.d. Lunas), di bulan
   * Tanggal Selesai Aktual, walau belum punya invoice. Nilai = Rincian Tagihan Jasa (tarif kontrak,
   * atau nominal jasa invoice bila sudah terbit), tanpa PPN, PPh 23, dan PNBP. Lokasi = lokasi
   * kegiatan order (POL bila kosong).
   */
  @ApiData(RevenueAnalyticsDto, 422)
  @Get('revenue')
  revenue(@Query() query: RevenueQueryDto) {
    return this.analytics.revenue(query);
  }
}
