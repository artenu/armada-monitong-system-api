import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { toBusinessDate } from '../common/dates.js';
import { Prisma } from '../generated/prisma/client.js';
import { BILLING_STAGE_STATUSES } from '../orders/order-workflow.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  computeRevenueAnalytics,
  orderLocation,
  type RevenueInvoice,
} from './revenue-analytics.js';
import type { RevenueQueryDto } from './dto/revenue-query.dto.js';

const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const yearStart = (year: number) => new Date(Date.UTC(year, 0, 1));
const yearEnd = (year: number) => new Date(Date.UTC(year, 11, 31));

/**
 * Hanya job yang sudah selesai di Operasional (status tahap Finance: Siap Ditagihkan s.d. Lunas).
 * Job yang masih berjalan, dibatalkan, atau dihapus tidak ikut dihitung.
 */
const COMPLETED_ORDER = {
  deletedAt: null,
  status: { in: [...BILLING_STAGE_STATUSES] },
} satisfies Prisma.OrderWhereInput;

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async revenue(query: RevenueQueryDto) {
    const today = toBusinessDate(
      new Date(),
      this.config.getOrThrow<string>('APP_TIMEZONE'),
    );
    const year = query.year ?? Number(today.slice(0, 4));

    // Tahun ini + tahun lalu (pembanding), dan pembayaran tahun ini atas invoice yang lebih lama
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: { not: 'Batal' },
        order: COMPLETED_ORDER,
        OR: [
          { invoiceDate: { gte: yearStart(year - 1), lte: yearEnd(year) } },
          { paymentDate: { gte: yearStart(year), lte: yearEnd(year) } },
        ],
      },
      select: {
        status: true,
        invoiceDate: true,
        paymentDate: true,
        subtotal: true,
        discount: true,
        order: {
          select: { orderNo: true, customer: true, service: true, data: true },
        },
      },
    });

    const invoices: RevenueInvoice[] = rows.map((r) => ({
      orderNo: r.order.orderNo,
      status: r.status,
      invoiceDate: dateOnly(r.invoiceDate),
      paymentDate: r.paymentDate ? dateOnly(r.paymentDate) : undefined,
      revenue: r.subtotal.sub(r.discount).toNumber(),
      customer: r.order.customer,
      service: r.order.service,
      location: orderLocation((r.order.data ?? {}) as Record<string, unknown>),
    }));

    const years = await this.prisma.$queryRaw<{ year: number }[]>`
      SELECT DISTINCT EXTRACT(YEAR FROM i.invoice_date)::int AS year
      FROM invoices i JOIN orders o ON o.id = i.order_id
      WHERE i.status <> 'Batal' AND o.deleted_at IS NULL
        AND o.status IN (${Prisma.join([...BILLING_STAGE_STATUSES])})`;
    const availableYears = [
      ...new Set([...years.map((y) => Number(y.year)), year]),
    ].sort((a, b) => b - a);

    const result = computeRevenueAnalytics(invoices, {
      year,
      month: query.month,
    });
    return { ...result, availableYears };
  }
}
