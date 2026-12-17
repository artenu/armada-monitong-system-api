import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { toBusinessDate } from '../common/dates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { jobServiceFee, type ContractRateData } from '../orders/job-fee.js';
import { actualCompleteDateOf } from '../orders/operation-dates.js';
import { BILLING_STAGE_STATUSES } from '../orders/order-workflow.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  computeRevenueAnalytics,
  orderLocation,
  type RevenueJob,
} from './revenue-analytics.js';
import type { RevenueQueryDto } from './dto/revenue-query.dto.js';

const PAID_STATUS = 'Lunas';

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
    const timezone = this.config.getOrThrow<string>('APP_TIMEZONE');
    const year =
      query.year ?? Number(toBusinessDate(new Date(), timezone).slice(0, 4));

    const [orders, rates] = await Promise.all([
      this.prisma.order.findMany({
        where: COMPLETED_ORDER,
        select: {
          orderNo: true,
          customer: true,
          service: true,
          data: true,
          updatedAt: true,
          // Bagian order ini di tiap invoice aktif (invoice gabungan menagih beberapa order)
          invoiceLinks: {
            where: { invoice: { status: { not: 'Batal' } } },
            orderBy: { invoice: { invoiceDate: 'asc' } },
            select: {
              jasaAmount: true,
              invoice: { select: { status: true, invoiceDate: true } },
            },
          },
        },
      }),
      this.prisma.contractRate.findMany({
        where: { status: 'Aktif' },
        orderBy: { position: 'asc' },
      }),
    ]);
    const contracts = rates.map((r): ContractRateData => ({
      ...(r.data as Record<string, unknown>),
      customerName: r.customerName,
      service: r.service,
      location: r.location,
      status: r.status,
    }));

    const jobs = orders.map((order): RevenueJob => {
      const data = (order.data ?? {}) as Record<string, unknown>;
      const invoices = order.invoiceLinks.map((l) => ({
        status: l.invoice.status,
        invoiceDate: l.invoice.invoiceDate,
        jasa: l.jasaAmount.toNumber(),
      }));
      const sumOf = (list: typeof invoices) =>
        list.reduce((sum, i) => sum + i.jasa, 0);
      // Nominal jasa yang sudah diterbitkan dipakai apa adanya; perubahan tarif tidak mengubahnya
      const fee =
        invoices.length > 0
          ? { amount: sumOf(invoices), priced: true }
          : jobServiceFee({ ...order, data }, contracts);
      return {
        orderNo: order.orderNo,
        // Data lama tanpa tanggal selesai: tanggal invoice, lalu perubahan terakhir
        completedDate:
          actualCompleteDateOf(data) ??
          invoices[0]?.invoiceDate.toISOString().slice(0, 10) ??
          toBusinessDate(order.updatedAt, timezone),
        revenue: fee.amount,
        collected: sumOf(invoices.filter((i) => i.status === PAID_STATUS)),
        invoiceCount: invoices.length,
        // Belum ditagih dan nilainya 0 = tarif kontrak atau kurs USD belum ada
        priced: invoices.length > 0 || (fee.priced && fee.amount > 0),
        customer: order.customer,
        service: order.service,
        location: orderLocation(data),
      };
    });

    const availableYears = [
      ...new Set([
        ...jobs.map((j) => Number(j.completedDate.slice(0, 4))),
        year,
      ]),
    ].sort((a, b) => b - a);
    const result = computeRevenueAnalytics(jobs, { year, month: query.month });
    return { ...result, availableYears };
  }
}
