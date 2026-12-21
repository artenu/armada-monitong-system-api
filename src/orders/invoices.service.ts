import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import { parseDateOnly, toBusinessDate } from '../common/dates.js';
import { validateFlexible, validationException } from '../common/validation.js';
import type { FieldError } from '../common/validation.js';
import {
  type Invoice,
  type InvoiceItem,
  type InvoiceOrder,
  type Order,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  COMBINABLE_STATUS,
  combineError,
  combineKey,
  lineDescription,
  splitShares,
  workDateKey,
} from './combined-invoice.js';
import { InvoiceCreateCoreDto, type ReturnOrderDto } from './dto/order.dto.js';
import {
  calculateInvoice,
  type InvoiceLineInput,
  invoiceNoKey,
  orderStatusFromInvoices,
  subtotalMismatch,
} from './invoice-math.js';
import {
  BILLING_STAGE_STATUSES,
  INVOICE_FROM,
  isRevision,
  PROTECTED_ORDER_KEYS,
  RETURN_BOTH,
  REVISION_STATUS,
} from './order-workflow.js';
import { jobServiceFee, type ContractRateData } from './job-fee.js';
import { OrdersRepository } from './orders.repository.js';
import { pnbpFields, type PnbpQuote } from './pnbp.js';
import { PnbpService } from './pnbp.service.js';

/** Field yang dihitung/diatur server, tidak diambil dari body ke kolom `data` invoice */
const INVOICE_COMPUTED_KEYS = [
  'id',
  'invoiceNo',
  'invoiceDate',
  'dueDate',
  'billTo',
  'items',
  'subtotal',
  'discount',
  'includePph23',
  'pnbpAmount',
  'status',
  'ppnAmount',
  'pph23Amount',
  'totalJasa',
  'grandTotal',
  'orderNo',
  // PNBP dihitung server dari Master Data Tarif PNBP; nilai dari browser diabaikan
  'includePnbp',
  'pnbpBarangAmount',
  'pnbpPengawasanAmount',
  'pnbpJasaPbmAmount',
  'pnbpAlatBeratAmount',
  'totalPnbpReimbursement',
  'pnbpDetail',
] as const;

/** Relasi yang selalu ikut dibaca bersama invoice */
const INVOICE_INCLUDE = {
  items: { orderBy: { position: 'asc' } },
  order: { select: { orderNo: true } },
  orders: {
    orderBy: { position: 'asc' },
    include: { order: { select: { orderNo: true } } },
  },
} satisfies Prisma.InvoiceInclude;

type InvoiceWithRelations = Invoice & {
  items: InvoiceItem[];
  order: Pick<Order, 'orderNo'>;
  orders: (InvoiceOrder & { order: Pick<Order, 'orderNo'> })[];
};

/** Invoice yang menagih order ini (invoice biasa maupun gabungan) */
const ofOrder = (orderId: string) =>
  ({ orders: { some: { orderId } } }) satisfies Prisma.InvoiceWhereInput;

/** Rincian PNBP satu order untuk disimpan di invoice_orders.data */
const pnbpShareData = (
  pnbp: PnbpQuote | undefined,
): Record<string, unknown> => ({
  ...pnbpFields(pnbp),
  ...(pnbp
    ? {
        pnbpDetail: {
          portName: pnbp.portName,
          activity: pnbp.activity,
          tonnage: pnbp.tonnage,
          free: pnbp.free,
          freeReason: pnbp.freeReason ?? null,
          hasMasterRate: pnbp.hasMasterRate,
          lines: pnbp.lines,
        },
      }
    : {}),
});

const num = (v: Prisma.Decimal | null | undefined) => (v ? v.toNumber() : 0);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const finite = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

export interface CreateInvoiceOptions {
  /** Status order yang boleh ditagih (endpoint lama lebih ketat) */
  allowedOrderStatuses?: readonly string[];
  /** Field tambahan yang ikut disimpan ke data order (kompatibilitas endpoint lama) */
  orderChanges?: Record<string, unknown>;
}

/**
 * Invoice: satu order hanya punya SATU invoice aktif (tidak Batal), selalu ke customer order
 * dengan nominal penuh (keputusan PO 14 Des 2026). Terbit ulang = batalkan yang lama dulu.
 * Nomor invoice diinput manual (unik, tanpa beda huruf besar/kecil).
 * PPN dan total dihitung server (invoice-math.ts); status order mengikuti invoice-nya.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersRepository,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly pnbp: PnbpService,
  ) {}

  private today() {
    return toBusinessDate(new Date(), this.config.getOrThrow('APP_TIMEZONE'));
  }

  /**
   * PNBP invoice ini: dihitung dari Master Data Tarif PNBP, hanya sekali per order.
   * `includePnbp` (boolean) dari form; frontend lama yang hanya mengirim `pnbpAmount` > 0 dianggap ikut.
   */
  private async resolvePnbp(
    order: Order,
    payload: Record<string, unknown>,
  ): Promise<PnbpQuote | undefined> {
    const include =
      typeof payload.includePnbp === 'boolean'
        ? payload.includePnbp
        : (finite(payload.pnbpAmount) ?? 0) > 0;
    if (!include) return undefined;
    const quote = await this.pnbp.quoteForOrder(order);
    if (quote.billedIn) {
      const message = `PNBP order ${order.orderNo} sudah ditagihkan di invoice ${quote.billedIn.invoiceNo}. PNBP hanya ditagih sekali per order; hapus centang "Sertakan Reimbursement PNBP".`;
      throw new ConflictException({
        message,
        errors: [{ field: 'includePnbp', message }],
      });
    }
    return quote;
  }

  /**
   * Tolak invoice kedua untuk order yang masih punya invoice aktif (tidak Batal).
   * Dipanggil sekali di awal (pesan cepat) dan sekali lagi di dalam transaksi yang mengunci order.
   */
  private async assertNoActiveInvoice(
    client: Pick<Prisma.TransactionClient, 'invoice'>,
    order: Pick<Order, 'id' | 'orderNo'>,
  ) {
    const active = await client.invoice.findFirst({
      where: { ...ofOrder(order.id), status: { not: 'Batal' } },
      select: { invoiceNo: true, status: true },
      orderBy: { createdAt: 'desc' },
    });
    if (active) {
      throw new ConflictException(
        `Order ${order.orderNo} sudah punya invoice ${active.invoiceNo} (${active.status}). Satu order hanya boleh punya satu invoice aktif; batalkan invoice itu dulu bila ingin menerbitkan ulang atau mengembalikan order.`,
      );
    }
  }

  /** Order bisa dikembalikan tepat setelah statusnya dibaca, jadi dicek lagi di dalam kunci */
  private async assertNotReturned(
    tx: Pick<Prisma.TransactionClient, 'order'>,
    order: Pick<Order, 'id' | 'orderNo'>,
  ) {
    const current = await tx.order.findUnique({
      where: { id: order.id },
      select: { status: true },
    });
    if (current && isRevision(current.status)) {
      throw new ConflictException(
        `Order ${order.orderNo} sedang dikembalikan untuk revisi. Tunggu sampai datanya diperbaiki.`,
      );
    }
  }

  /**
   * Kembalikan order ke Operasional atau Sales karena datanya salah. Hanya order yang belum ditagih;
   * bila ada invoice aktif, batalkan invoice-nya dulu. Memakai kunci yang sama dengan penerbitan
   * invoice supaya order tidak dikembalikan dan ditagih bersamaan.
   */
  async returnForRevision(
    orderNo: string,
    dto: ReturnOrderDto,
    user: AuthUser,
  ) {
    const reason = dto.reason.trim();
    if (reason.length < 5) {
      throw validationException([
        { field: 'reason', message: 'Alasan pengembalian minimal 5 karakter' },
      ]);
    }
    const both = dto.target === RETURN_BOTH;
    const opsReason = both ? (dto.opsReason ?? '').trim() : null;
    if (opsReason !== null && opsReason.length < 5) {
      throw validationException([
        {
          field: 'opsReason',
          message: 'Alasan untuk Operasional minimal 5 karakter',
        },
      ]);
    }
    const { id } = await this.orders.getOrThrow(orderNo);
    const { from, updated } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const order = await this.orders.getOrThrow(orderNo, tx);
      if (order.status === 'Lunas') {
        throw new ConflictException(
          `Order ${orderNo} sudah Lunas sehingga tidak bisa dikembalikan untuk revisi.`,
        );
      }
      await this.assertNoActiveInvoice(tx, order);
      if (!INVOICE_FROM.includes(order.status)) {
        throw new ConflictException(
          `Order ${orderNo} berstatus "${order.status}". Hanya order Siap Ditagihkan yang bisa dikembalikan untuk revisi.`,
        );
      }
      const changes = {
        revisionTarget: both ? 'Sales' : dto.target,
        revisionReason: reason,
        revisionRequestedBy: user.name,
        revisionRequestedAt: new Date().toISOString(),
        revisionOpsReason: opsReason,
      };
      return {
        from: order.status,
        updated: await this.orders.update(order, changes, REVISION_STATUS, tx),
      };
    });
    await this.audit.record(user, 'order.revision_request', 'order', orderNo, {
      from,
      to: updated.status,
      target: dto.target,
      reason,
      ...(opsReason ? { opsReason } : {}),
    });
    return this.orders.toResponse(updated);
  }

  // ---------- Baca ----------

  async list(filter: { orderNo?: string; status?: string }) {
    const invoices = await this.prisma.invoice.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.orderNo
          ? { orders: { some: { order: { orderNo: filter.orderNo } } } }
          : {}),
      },
      include: INVOICE_INCLUDE,
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
    });
    return invoices.map((i) => this.toResponse(i));
  }

  async findOne(id: string) {
    return this.toResponse(await this.getOrThrow(id));
  }

  /** Cek nomor invoice sebelum disimpan (untuk validasi form) */
  async checkNumber(invoiceNo: string) {
    const key = invoiceNoKey(invoiceNo ?? '');
    if (!key) {
      return { available: false, message: 'Nomor invoice wajib diisi' };
    }
    const used = await this.prisma.invoice.findUnique({
      where: { invoiceNoKey: key },
      include: { order: { select: { orderNo: true } } },
    });
    return used
      ? {
          available: false,
          message: `Nomor invoice sudah dipakai di ${used.order.orderNo} (${used.billTo}).`,
          usedBy: { invoiceId: used.id, orderNo: used.order.orderNo },
        }
      : { available: true, message: 'Nomor invoice tersedia' };
  }

  // ---------- Buat ----------

  async create(
    orderNo: string,
    body: unknown,
    user: AuthUser,
    options: CreateInvoiceOptions = {},
  ) {
    const order = await this.orders.getOrThrow(orderNo);
    const allowed = options.allowedOrderStatuses ?? BILLING_STAGE_STATUSES;
    if (!allowed.includes(order.status)) {
      throw new ConflictException(
        `Order ${orderNo} berstatus "${order.status}" sehingga belum/tidak dapat ditagihkan. Status yang diizinkan: ${allowed.join(', ')}.`,
      );
    }
    await this.assertNoActiveInvoice(this.prisma, order);
    const payload = await validateFlexible(InvoiceCreateCoreDto, body);
    // Invoice langsung berstatus "Terkirim", jadi dokumen resminya wajib ada (keputusan PO 2 Des 2026)
    if (
      typeof payload.invoiceDocUrl !== 'string' ||
      !payload.invoiceDocUrl.trim()
    ) {
      throw validationException([
        {
          field: 'invoiceDocUrl',
          message:
            'Unggah dokumen invoice resmi (PDF/gambar) sebelum menerbitkan invoice.',
        },
      ]);
    }
    const items = this.parseItems(payload.items);
    if (!items?.length && typeof payload.subtotal !== 'number') {
      throw validationException([
        { field: 'subtotal', message: 'Isi baris item atau subtotal jasa' },
      ]);
    }
    const pnbp = await this.resolvePnbp(order, payload);
    const totals = calculateInvoice({
      items,
      subtotal: finite(payload.subtotal),
      discount: finite(payload.discount),
      pnbpAmount: pnbp?.total ?? 0,
    });
    if (subtotalMismatch(totals, finite(payload.subtotal))) {
      const rp = (v: number | Prisma.Decimal) =>
        `Rp ${Number(v).toLocaleString('id-ID')}`;
      throw validationException([
        {
          field: 'subtotal',
          message: `Subtotal (${rp(finite(payload.subtotal) ?? 0)}) tidak sama dengan jumlah rincian item (${rp(totals.subtotal)}). Sesuaikan qty/harga item, atau kirim subtotal saja tanpa items.`,
        },
      ]);
    }
    const invoiceNo = String(payload.invoiceNo).trim();
    const lines =
      totals.lines.length > 0
        ? totals.lines
        : [
            {
              description:
                typeof payload.itemDescription === 'string' &&
                payload.itemDescription.trim()
                  ? payload.itemDescription.trim()
                  : order.service,
              qty: new Prisma.Decimal(1),
              unitPrice: totals.subtotal,
              amount: totals.subtotal,
            },
          ];
    const extra: Record<string, unknown> = {
      ...Object.fromEntries(
        Object.entries(payload).filter(
          ([k]) => !(INVOICE_COMPUTED_KEYS as readonly string[]).includes(k),
        ),
      ),
      includePnbp: pnbp !== undefined,
      ...pnbpShareData(pnbp),
    };

    let created: InvoiceWithRelations;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // Kunci per order sampai transaksi selesai: dua permintaan bersamaan tidak bisa sama-sama lolos cek
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${order.id}))`;
        await this.assertNotReturned(tx, order);
        await this.assertNoActiveInvoice(tx, order);
        return tx.invoice.create({
          data: {
            invoiceNo,
            invoiceNoKey: invoiceNoKey(invoiceNo),
            orderId: order.id,
            billTo:
              typeof payload.billTo === 'string' && payload.billTo.trim()
                ? payload.billTo.trim()
                : order.customer,
            status: 'Terkirim',
            invoiceDate: parseDateOnly(payload.invoiceDate) as Date,
            dueDate: parseDateOnly(payload.dueDate),
            subtotal: totals.subtotal,
            discount: totals.discount,
            ppnRate: totals.ppnRate,
            ppnAmount: totals.ppnAmount,
            totalJasa: totals.totalJasa,
            pnbpAmount: totals.pnbpAmount,
            grandTotal: totals.grandTotal,
            sentDate: parseDateOnly(this.today()),
            data: extra as Prisma.InputJsonValue,
            createdById: user.id,
            items: {
              create: lines.map((l, position) => ({
                position,
                itemCode: 'itemCode' in l ? l.itemCode : undefined,
                description: l.description,
                qty: l.qty,
                unit: 'unit' in l ? l.unit : undefined,
                unitPrice: l.unitPrice,
                amount: l.amount,
              })),
            },
            orders: {
              create: {
                orderId: order.id,
                position: 0,
                jasaAmount: totals.subtotal.sub(totals.discount),
                ppnAmount: totals.ppnAmount,
                pnbpAmount: totals.pnbpAmount,
                grandTotal: totals.grandTotal,
                data: pnbpShareData(pnbp) as Prisma.InputJsonValue,
              },
            },
          },
          include: INVOICE_INCLUDE,
        });
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const { message } = await this.checkNumber(invoiceNo);
        throw new ConflictException({
          message,
          errors: [{ field: 'invoiceNo', message }],
        });
      }
      throw err;
    }

    await this.syncOrder(order.id, options.orderChanges);
    await this.audit.record(user, 'invoice.create', 'invoice', created.id, {
      invoiceNo,
      orderNo,
      billTo: created.billTo,
      grandTotal: created.grandTotal.toString(),
    });
    return this.toResponse(created);
  }

  // ---------- Invoice gabungan (RKBM saja, kapal sama) ----------

  private async activeContracts(): Promise<ContractRateData[]> {
    const rates = await this.prisma.contractRate.findMany({
      where: { status: 'Aktif' },
      orderBy: { position: 'asc' },
    });
    return rates.map((r) => ({
      ...(r.data as Record<string, unknown>),
      customerName: r.customerName,
      service: r.service,
      location: r.location,
      status: r.status,
    }));
  }

  private static combinable(order: Order) {
    const data = (order.data ?? {}) as Record<string, unknown>;
    return {
      orderNo: order.orderNo,
      customer: order.customer,
      service: order.service,
      vessel: order.vessel,
      rkbmType: data.rkbmType,
      startDate: data.startDate,
      data,
    };
  }

  /** Nilai jasa & PNBP satu order untuk invoice gabungan (rumus = modal invoice / Analitik) */
  private async orderBill(order: Order, contracts: ContractRateData[]) {
    const data = (order.data ?? {}) as Record<string, unknown>;
    const fee = jobServiceFee({ ...order, data }, contracts);
    const pnbp = await this.pnbp.quoteForOrder(order);
    return {
      jasaAmount: fee.priced ? fee.amount : 0,
      priced: fee.priced && fee.amount > 0,
      pnbp,
      tonnage:
        (typeof data.finalDsr === 'number' && data.finalDsr > 0
          ? data.finalDsr
          : typeof data.estimatedTonnage === 'number'
            ? data.estimatedTonnage
            : 0) || 0,
    };
  }

  /**
   * Order lain yang bisa ditagih bersama order ini dalam satu invoice: order RKBM dengan customer,
   * Mother Vessel, dan jenis RKBM sama, status Siap Ditagihkan, belum punya invoice aktif.
   * Order ini selalu ada di urutan pertama.
   */
  async combinableFor(orderNo: string) {
    const order = await this.orders.getOrThrow(orderNo);
    const key = combineKey(InvoicesService.combinable(order));
    if (key.key === null) {
      return { orderNo, eligible: false, reason: key.reason, orders: [] };
    }
    const candidates = await this.prisma.order.findMany({
      where: {
        deletedAt: null,
        status: COMBINABLE_STATUS,
        // Kapal & jenis RKBM dicocokkan lewat combineKey (spasi ganda / huruf besar-kecil diabaikan)
        customer: { equals: order.customer, mode: 'insensitive' },
        invoiceLinks: { none: { invoice: { status: { not: 'Batal' } } } },
      },
      orderBy: { orderNo: 'asc' },
    });
    const group = [
      order,
      ...candidates.filter(
        (o) =>
          o.id !== order.id &&
          combineKey(InvoicesService.combinable(o)).key === key.key,
      ),
    ];
    const contracts = await this.activeContracts();
    const orders = [];
    for (const o of group) {
      const bill = await this.orderBill(o, contracts);
      const c = InvoicesService.combinable(o);
      orders.push({
        orderNo: o.orderNo,
        status: o.status,
        customer: o.customer,
        vessel: o.vessel,
        service: o.service,
        rkbmType: typeof c.rkbmType === 'string' ? c.rkbmType : null,
        startDate: workDateKey(c.startDate) || null,
        description: lineDescription(c),
        tonnage: bill.tonnage,
        jasaAmount: bill.jasaAmount,
        priced: bill.priced,
        pnbpAmount: bill.pnbp.total,
        pnbpBilledIn: bill.pnbp.billedIn?.invoiceNo ?? null,
        actualCompleteDate:
          typeof c.data.actualCompleteDate === 'string'
            ? c.data.actualCompleteDate
            : null,
      });
    }
    const self = orders[0];
    const reason =
      self.status !== COMBINABLE_STATUS
        ? `${orderNo} berstatus "${self.status}"; hanya order Siap Ditagihkan yang bisa digabung.`
        : orders.length < 2
          ? 'Belum ada order lain dengan customer, Mother Vessel, jenis RKBM, dan Tanggal Pekerjaan yang sama yang siap ditagih.'
          : undefined;
    return { orderNo, eligible: !reason, reason, orders };
  }

  /**
   * Terbitkan SATU invoice untuk beberapa order RKBM (customer, Mother Vessel, dan jenis
   * RKBM sama). Nilai jasa per order dihitung server dari tarif kontrak, PPN dari total, PNBP
   * dijumlahkan. Status invoice (Diterima, Lunas, Batal) berlaku untuk semua order di dalamnya.
   */
  async createCombined(body: unknown, user: AuthUser) {
    const raw = (typeof body === 'object' && body !== null ? body : {}) as {
      orderNos?: unknown;
    };
    const orderNos = Array.isArray(raw.orderNos)
      ? raw.orderNos.filter((v): v is string => typeof v === 'string')
      : [];
    if (
      orderNos.length !==
      (Array.isArray(raw.orderNos) ? raw.orderNos.length : -1)
    ) {
      throw validationException([
        {
          field: 'orderNos',
          message: 'Pilih order yang akan digabung (daftar nomor JOB).',
        },
      ]);
    }
    const payload = await validateFlexible(InvoiceCreateCoreDto, body);
    const orders: Order[] = [];
    for (const no of orderNos) orders.push(await this.orders.getOrThrow(no));
    const error = combineError(
      orders.map((o) => InvoicesService.combinable(o)),
    );
    if (error) {
      throw validationException([{ field: 'orderNos', message: error }]);
    }
    const notReady = orders.find((o) => o.status !== COMBINABLE_STATUS);
    if (notReady) {
      throw new ConflictException(
        `Order ${notReady.orderNo} berstatus "${notReady.status}"; hanya order Siap Ditagihkan yang bisa digabung.`,
      );
    }
    for (const o of orders) await this.assertNoActiveInvoice(this.prisma, o);
    if (
      typeof payload.invoiceDocUrl !== 'string' ||
      !payload.invoiceDocUrl.trim()
    ) {
      throw validationException([
        {
          field: 'invoiceDocUrl',
          message:
            'Unggah dokumen invoice resmi (PDF/gambar) sebelum menerbitkan invoice.',
        },
      ]);
    }
    const includePnbp = payload.includePnbp !== false;
    const contracts = await this.activeContracts();
    const bills: { order: Order; jasaAmount: number; pnbp?: PnbpQuote }[] = [];
    for (const o of orders) {
      const bill = await this.orderBill(o, contracts);
      if (!bill.priced) {
        throw new ConflictException(
          `Nilai jasa ${o.orderNo} belum bisa dihitung (tarif kontrak tidak ditemukan). Lengkapi Master Data Tarif Kontrak dulu.`,
        );
      }
      if (includePnbp && bill.pnbp.billedIn && bill.pnbp.total > 0) {
        const message = `PNBP ${o.orderNo} sudah ditagihkan di invoice ${bill.pnbp.billedIn.invoiceNo}. Hapus centang "Sertakan Reimbursement PNBP".`;
        throw new ConflictException({
          message,
          errors: [{ field: 'includePnbp', message }],
        });
      }
      const pnbp =
        includePnbp && bill.pnbp.applicable && !bill.pnbp.free
          ? bill.pnbp
          : undefined;
      bills.push({ order: o, jasaAmount: bill.jasaAmount, pnbp });
    }
    const totals = calculateInvoice({
      items: bills.map((b) => ({
        description: lineDescription(InvoicesService.combinable(b.order)),
        qty: 1,
        unitPrice: b.jasaAmount,
      })),
      pnbpAmount: bills.reduce((sum, b) => sum + (b.pnbp?.total ?? 0), 0),
    });
    const shares = splitShares(
      bills.map((b, i) => ({
        jasaAmount: totals.lines[i].amount,
        pnbpAmount: new Prisma.Decimal(b.pnbp?.total ?? 0),
      })),
      totals.ppnAmount,
    );
    const invoiceNo = String(payload.invoiceNo).trim();
    const extra = {
      ...Object.fromEntries(
        Object.entries(payload).filter(
          ([k]) =>
            !(INVOICE_COMPUTED_KEYS as readonly string[]).includes(k) &&
            k !== 'orderNos',
        ),
      ),
      includePnbp,
      combined: true,
    };

    let created: InvoiceWithRelations;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // Kunci semua order (urutan tetap agar tidak saling menunggu)
        for (const o of [...orders].sort((a, b) => a.id.localeCompare(b.id))) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${o.id}))`;
        }
        for (const o of orders) {
          await this.assertNotReturned(tx, o);
          await this.assertNoActiveInvoice(tx, o);
        }
        return tx.invoice.create({
          data: {
            invoiceNo,
            invoiceNoKey: invoiceNoKey(invoiceNo),
            orderId: orders[0].id,
            billTo:
              typeof payload.billTo === 'string' && payload.billTo.trim()
                ? payload.billTo.trim()
                : orders[0].customer,
            status: 'Terkirim',
            invoiceDate: parseDateOnly(payload.invoiceDate) as Date,
            dueDate: parseDateOnly(payload.dueDate),
            subtotal: totals.subtotal,
            discount: totals.discount,
            ppnRate: totals.ppnRate,
            ppnAmount: totals.ppnAmount,
            totalJasa: totals.totalJasa,
            pnbpAmount: totals.pnbpAmount,
            grandTotal: totals.grandTotal,
            sentDate: parseDateOnly(this.today()),
            data: extra as Prisma.InputJsonValue,
            createdById: user.id,
            items: {
              create: totals.lines.map((l, position) => ({
                position,
                description: l.description,
                qty: l.qty,
                unitPrice: l.unitPrice,
                amount: l.amount,
              })),
            },
            orders: {
              create: bills.map((b, position) => ({
                orderId: b.order.id,
                position,
                ...shares[position],
                data: pnbpShareData(b.pnbp) as Prisma.InputJsonValue,
              })),
            },
          },
          include: INVOICE_INCLUDE,
        });
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const { message } = await this.checkNumber(invoiceNo);
        throw new ConflictException({
          message,
          errors: [{ field: 'invoiceNo', message }],
        });
      }
      throw err;
    }

    for (const o of orders) await this.syncOrder(o.id);
    await this.audit.record(user, 'invoice.create', 'invoice', created.id, {
      invoiceNo,
      orderNo: orderNos[0],
      orderNos,
      combined: true,
      billTo: created.billTo,
      grandTotal: created.grandTotal.toString(),
    });
    return this.toResponse(created);
  }

  // ---------- Status invoice ----------

  async markReceived(
    id: string,
    receivedDate: string | undefined,
    user: AuthUser,
  ) {
    const invoice = await this.getOrThrow(id);
    this.assertInvoiceStatus(invoice, ['Terkirim'], 'dikonfirmasi diterima');
    const updated = await this.update(invoice, {
      status: 'Diterima',
      receivedDate: parseDateOnly(receivedDate ?? this.today()),
    });
    await this.audit.record(user, 'invoice.received', 'invoice', id, {
      invoiceNo: invoice.invoiceNo,
    });
    return updated;
  }

  async confirmPayment(
    id: string,
    paymentDate: string,
    paymentNotes: string | undefined,
    user: AuthUser,
  ) {
    const invoice = await this.getOrThrow(id);
    this.assertInvoiceStatus(
      invoice,
      ['Terkirim', 'Diterima'],
      'dikonfirmasi lunas',
    );
    const updated = await this.update(invoice, {
      status: 'Lunas',
      paymentDate: parseDateOnly(paymentDate),
      paymentNotes: paymentNotes ?? '',
    });
    await this.audit.record(user, 'invoice.payment', 'invoice', id, {
      invoiceNo: invoice.invoiceNo,
      paymentDate,
    });
    return updated;
  }

  /** Batalkan invoice (mis. salah input). Nomornya bebas dipakai lagi. */
  async cancel(id: string, reason: string, user: AuthUser) {
    const invoice = await this.getOrThrow(id);
    this.assertInvoiceStatus(invoice, ['Terkirim', 'Diterima'], 'dibatalkan');
    const updated = await this.update(invoice, {
      status: 'Batal',
      cancelledAt: new Date(),
      cancelReason: reason.trim(),
      invoiceNoKey: `${invoice.invoiceNoKey}#batal#${invoice.id}`,
    });
    await this.audit.record(user, 'invoice.cancel', 'invoice', id, {
      invoiceNo: invoice.invoiceNo,
      reason,
    });
    return updated;
  }

  /** Invoice aktif (tidak batal) milik order, untuk endpoint lama per order */
  async activeForOrder(orderId: string) {
    return this.prisma.invoice.findMany({
      where: { ...ofOrder(orderId), status: { not: 'Batal' } },
      include: INVOICE_INCLUDE,
    });
  }

  // ---------- Internal ----------

  private async update(
    invoice: InvoiceWithRelations,
    data: Prisma.InvoiceUpdateInput,
  ) {
    const saved = await this.prisma.invoice.update({
      where: { id: invoice.id },
      data,
      include: INVOICE_INCLUDE,
    });
    for (const link of saved.orders) await this.syncOrder(link.orderId);
    return this.toResponse(saved);
  }

  /**
   * Samakan status & ringkasan order dengan invoice-invoice-nya.
   * Field lama (invoiceNo, totalInvoice, sentDate, ...) tetap diisi agar frontend lama berjalan.
   */
  async syncOrder(orderId: string, extraChanges: Record<string, unknown> = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const order = await this.prisma.order.findUniqueOrThrow({
        where: { id: orderId },
      });
      const invoices = await this.prisma.invoice.findMany({
        where: ofOrder(orderId),
        orderBy: { createdAt: 'asc' },
        include: {
          orders: {
            orderBy: { position: 'asc' },
            include: { order: { select: { orderNo: true } } },
          },
        },
      });
      /** Bagian order ini di sebuah invoice (invoice gabungan menagih beberapa order) */
      const shareOf = (i: (typeof invoices)[number]) =>
        i.orders.find((l) => l.orderId === orderId);
      const active = invoices.filter((i) => i.status !== 'Batal');
      const status = orderStatusFromInvoices(
        order.status,
        invoices.map((i) => i.status),
      );
      const latest = (pick: (i: Invoice) => Date | null) =>
        active
          .map(pick)
          .filter((d): d is Date => d !== null)
          .sort((a, b) => +b - +a)[0] ?? null;
      // Dokumen invoice resmi disimpan di `data` tiap invoice; tabel Billing membacanya dari order
      const docOf = (i: Invoice) => {
        const data = (i.data ?? {}) as Record<string, unknown>;
        const url =
          typeof data.invoiceDocUrl === 'string'
            ? data.invoiceDocUrl.trim()
            : '';
        const name =
          typeof data.invoiceDocName === 'string' && data.invoiceDocName.trim()
            ? data.invoiceDocName.trim()
            : url.split('/').pop();
        return url ? { invoiceDocUrl: url, invoiceDocName: name } : {};
      };
      const latestDoc = [...active]
        .reverse()
        .map(docOf)
        .find((d) => d.invoiceDocUrl);
      // Rincian PNBP order = invoice aktif yang memuat PNBP order ini (maksimal satu per order)
      const pnbpInvoice = active.find((i) => num(shareOf(i)?.pnbpAmount) > 0);
      const pnbpShare = pnbpInvoice ? shareOf(pnbpInvoice) : undefined;
      const pnbpData = (pnbpShare?.data ?? {}) as Record<string, unknown>;
      const pnbpOf = (k: string) => finite(pnbpData[k]) ?? 0;
      const summary = {
        pnbpBarangAmount: pnbpOf('pnbpBarangAmount'),
        pnbpPengawasanAmount: pnbpOf('pnbpPengawasanAmount'),
        pnbpJasaPbmAmount: pnbpOf('pnbpJasaPbmAmount'),
        pnbpAlatBeratAmount: pnbpOf('pnbpAlatBeratAmount'),
        totalPnbpReimbursement: num(pnbpShare?.pnbpAmount),
        pnbpInvoiceNo: pnbpInvoice?.invoiceNo ?? null,
        invoices: invoices.map((i) => ({
          id: i.id,
          invoiceNo: i.invoiceNo,
          billTo: i.billTo,
          status: i.status,
          invoiceDate: day(i.invoiceDate),
          grandTotal: num(i.grandTotal),
          pnbpAmount: num(shareOf(i)?.pnbpAmount),
          /** Bagian order ini (jasa + PPN + PNBP); sama dengan grandTotal untuk invoice biasa */
          orderTotal: num(shareOf(i)?.grandTotal),
          combined: i.orders.length > 1,
          orderNos: i.orders.map((l) => l.order.orderNo),
          ...docOf(i),
        })),
        invoiceDocUrl: latestDoc?.invoiceDocUrl ?? null,
        invoiceDocName: latestDoc?.invoiceDocName ?? null,
        invoiceNo: active.length
          ? active.map((i) => i.invoiceNo).join(', ')
          : null,
        // Invoice gabungan: hanya bagian order ini, supaya total semua order tidak terhitung ganda
        totalInvoice: active.reduce(
          (s, i) => s + num(shareOf(i)?.grandTotal),
          0,
        ),
        sentDate: day(
          active
            .map((i) => i.sentDate)
            .filter((d): d is Date => d !== null)
            .sort((a, b) => +a - +b)[0] ?? null,
        ),
        receivedDate: ['Diterima', 'Lunas'].includes(status)
          ? day(latest((i) => i.receivedDate))
          : null,
        paymentDate:
          status === 'Lunas' ? day(latest((i) => i.paymentDate)) : null,
      };
      if (status === 'Lunas') {
        const notes = active.map((i) => i.paymentNotes).filter(Boolean);
        Object.assign(summary, { paymentNotes: notes.join('; ') });
      }
      const changes = {
        ...Object.fromEntries(
          Object.entries(extraChanges).filter(
            ([k]) => !(PROTECTED_ORDER_KEYS as readonly string[]).includes(k),
          ),
        ),
        ...summary,
      };
      try {
        return await this.orders.update(order, changes, status);
      } catch (err) {
        if (!(err instanceof ConflictException) || attempt === 2) throw err;
      }
    }
    throw new ConflictException('Gagal memperbarui order. Silakan coba lagi.');
  }

  private parseItems(raw: unknown): InvoiceLineInput[] | undefined {
    if (raw === undefined || raw === null) return undefined;
    const errors: FieldError[] = [];
    if (!Array.isArray(raw)) {
      throw validationException([
        { field: 'items', message: 'Items harus berupa daftar' },
      ]);
    }
    const items = raw.map((r, i) => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<
        string,
        unknown
      >;
      const description =
        typeof item.description === 'string' ? item.description.trim() : '';
      const qty = finite(item.qty);
      const unitPrice = finite(item.unitPrice);
      if (!description)
        errors.push({
          field: `items.${i}.description`,
          message: 'Deskripsi item wajib diisi',
        });
      if (qty === undefined || qty < 0)
        errors.push({
          field: `items.${i}.qty`,
          message: 'Qty harus angka >= 0',
        });
      if (unitPrice === undefined || unitPrice < 0)
        errors.push({
          field: `items.${i}.unitPrice`,
          message: 'Harga satuan harus angka >= 0',
        });
      return {
        itemCode: typeof item.itemCode === 'string' ? item.itemCode : undefined,
        description,
        qty: qty ?? 0,
        unit: typeof item.unit === 'string' ? item.unit : undefined,
        unitPrice: unitPrice ?? 0,
      };
    });
    if (errors.length > 0) throw validationException(errors);
    return items;
  }

  private async getOrThrow(id: string): Promise<InvoiceWithRelations> {
    const invoice = await this.prisma.invoice
      .findUnique({
        where: { id },
        include: INVOICE_INCLUDE,
      })
      .catch(() => null);
    if (!invoice) {
      throw new NotFoundException(`Invoice ${id} tidak ditemukan.`);
    }
    return invoice;
  }

  private assertInvoiceStatus(
    invoice: Invoice,
    allowed: string[],
    action: string,
  ) {
    if (!allowed.includes(invoice.status)) {
      throw new ConflictException(
        `Invoice ${invoice.invoiceNo} berstatus "${invoice.status}" sehingga tidak dapat ${action}.`,
      );
    }
  }

  toResponse(i: InvoiceWithRelations) {
    return {
      ...((i.data ?? {}) as Record<string, unknown>),
      id: i.id,
      invoiceNo: i.invoiceNo,
      orderNo: i.order.orderNo,
      billTo: i.billTo,
      status: i.status,
      invoiceDate: day(i.invoiceDate),
      dueDate: day(i.dueDate),
      currency: i.currency,
      items: i.items.map((it) => ({
        itemCode: it.itemCode,
        description: it.description,
        qty: num(it.qty),
        unit: it.unit,
        unitPrice: num(it.unitPrice),
        amount: num(it.amount),
      })),
      subtotal: num(i.subtotal),
      discount: num(i.discount),
      ppnRate: num(i.ppnRate),
      ppnAmount: num(i.ppnAmount),
      includePph23: i.includePph23,
      pph23Amount: num(i.pph23Amount),
      totalJasa: num(i.totalJasa),
      pnbpAmount: num(i.pnbpAmount),
      grandTotal: num(i.grandTotal),
      /** Invoice gabungan menagih lebih dari satu order */
      combined: i.orders.length > 1,
      orders: i.orders.map((l) => ({
        orderNo: l.order.orderNo,
        jasaAmount: num(l.jasaAmount),
        ppnAmount: num(l.ppnAmount),
        pnbpAmount: num(l.pnbpAmount),
        grandTotal: num(l.grandTotal),
      })),
      sentDate: day(i.sentDate),
      receivedDate: day(i.receivedDate),
      paymentDate: day(i.paymentDate),
      paymentNotes: i.paymentNotes,
      cancelledAt: i.cancelledAt?.toISOString() ?? null,
      cancelReason: i.cancelReason,
      createdAt: i.createdAt.toISOString(),
    };
  }
}
