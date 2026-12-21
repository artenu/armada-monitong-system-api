import { Injectable } from '@nestjs/common';
import type { Order } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PnbpQuoteDto } from './dto/order.dto.js';
import { OrdersRepository } from './orders.repository.js';
import {
  type AlatBeratTier,
  type PnbpCustomer,
  type PnbpInput,
  type PnbpQuote,
  type PnbpRate,
  quotePnbp,
} from './pnbp.js';

const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
const positive = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
const finiteOrUndefined = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Tabel tier alat berat dari data Master PNBP (JSON); baris yang tidak lengkap dibuang */
const alatBeratTiersOf = (v: unknown): AlatBeratTier[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const tiers = v.flatMap((row): AlatBeratTier[] => {
    if (!row || typeof row !== 'object') return [];
    const r = row as Record<string, unknown>;
    const minTon = finiteOrUndefined(r.minTon);
    const hargaSewa = positive(r.hargaSewa);
    if (minTon === undefined || hargaSewa === undefined) return [];
    return [{ minTon, maxTon: finiteOrUndefined(r.maxTon), hargaSewa }];
  });
  return tiers.length > 0 ? tiers : undefined;
};

export interface OrderPnbpQuote extends PnbpQuote {
  /** Invoice aktif yang sudah memuat PNBP order ini (PNBP hanya ditagih sekali per order) */
  billedIn: { invoiceId: string; invoiceNo: string; amount: number } | null;
}

/** Hitung PNBP dari Master Data Tarif PNBP (aktif) untuk form Sales maupun invoice Finance */
@Injectable()
export class PnbpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersRepository,
  ) {}

  async quote(input: PnbpInput): Promise<PnbpQuote> {
    const [rates, customers] = await Promise.all([
      this.activeRates(),
      this.customers(),
    ]);
    return quotePnbp(input, rates, customers);
  }

  /** PNBP order untuk invoice: tonase = Final DSR (fallback estimasi tonase Sales) */
  async quoteForOrderNo(orderNo: string): Promise<OrderPnbpQuote> {
    return this.quoteForOrder(await this.orders.getOrThrow(orderNo));
  }

  async quoteForOrder(order: Order): Promise<OrderPnbpQuote> {
    const [quote, billed] = await Promise.all([
      this.quote(PnbpService.inputOf(order)),
      // Bagian order ini di invoice aktif (invoice gabungan menagih PNBP beberapa order)
      this.prisma.invoiceOrder.findFirst({
        where: {
          orderId: order.id,
          pnbpAmount: { gt: 0 },
          invoice: { status: { not: 'Batal' } },
        },
        include: { invoice: { select: { id: true, invoiceNo: true } } },
        orderBy: { invoice: { createdAt: 'asc' } },
      }),
    ]);
    return {
      ...quote,
      billedIn: billed
        ? {
            invoiceId: billed.invoice.id,
            invoiceNo: billed.invoice.invoiceNo,
            amount: billed.pnbpAmount.toNumber(),
          }
        : null,
    };
  }

  static inputOf(order: Order): PnbpInput {
    const d = (order.data ?? {}) as Record<string, unknown>;
    return {
      service: order.service,
      customer: order.customer,
      activityType: text(d.activityType),
      tonnage:
        positive(d.finalDsr) ?? finiteOrUndefined(d.estimatedTonnage) ?? 0,
      pod: text(d.pod),
      pol: text(d.pol),
      kegiatanLokasi: text(d.kegiatanLokasi),
      endUser: text(d.endUser),
      polJettyType: text(d.polJettyType),
      shipmentType: text(d.shipmentType),
    };
  }

  static inputOfDto(dto: PnbpQuoteDto): PnbpInput {
    return {
      service: dto.service,
      activityType: dto.activityType,
      tonnage: dto.tonnage ?? 0,
      pod: dto.pod,
      pol: dto.pol,
      kegiatanLokasi: dto.kegiatanLokasi,
      customer: dto.customer,
      endUser: dto.endUser,
      polJettyType: dto.polJettyType,
      shipmentType: dto.shipmentType,
    };
  }

  private async activeRates(): Promise<PnbpRate[]> {
    const rows = await this.prisma.pnbpPortRate.findMany({
      where: { status: 'Aktif' },
      orderBy: { position: 'asc' },
    });
    return rows.map((r) => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      return {
        portName: r.portName,
        barangEksporPerTon: finiteOrUndefined(d.barangEksporPerTon),
        barangDomestikPerTon: finiteOrUndefined(d.barangDomestikPerTon),
        pbmPerTon: finiteOrUndefined(d.pbmPerTon),
        rkbmPbmPerTon: finiteOrUndefined(d.rkbmPbmPerTon),
        alatBeratTiers: alatBeratTiersOf(d.alatBeratTiers),
        alatBeratPercent: finiteOrUndefined(d.alatBeratPercent),
      };
    });
  }

  private async customers(): Promise<PnbpCustomer[]> {
    const rows = await this.prisma.masterItem.findMany({
      where: { resource: 'customer' },
      select: { kode: true, nama: true, data: true },
    });
    return rows.map((r) => ({
      kode: r.kode,
      nama: r.nama,
      namaLengkap: text(
        (r.data as Record<string, unknown> | null)?.namaLengkap,
      ),
    }));
  }
}
