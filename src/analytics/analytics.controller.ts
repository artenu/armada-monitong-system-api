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
   * Rekap pendapatan bulanan/tahunan dan performa per customer, layanan, dan lokasi
   *
   * @remarks Pendapatan = DPP invoice (subtotal - diskon), tanpa PPN, PPh 23, dan PNBP
   * reimbursement. "Ditagih" menurut tanggal invoice, "Diterima" menurut tanggal pembayaran
   * invoice Lunas. Invoice Batal dan order yang dihapus tidak dihitung. Lokasi = lokasi kegiatan
   * order (POL bila kosong).
   */
  @ApiData(RevenueAnalyticsDto, 422)
  @Get('revenue')
  revenue(@Query() query: RevenueQueryDto) {
    return this.analytics.revenue(query);
  }
}
