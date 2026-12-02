import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { toBusinessDate } from '../common/dates.js';
import { validateFlexible } from '../common/validation.js';
import type { ConfirmPaymentDto, MarkReceivedDto } from './dto/order.dto.js';
import { InvoiceCoreDto } from './dto/order.dto.js';
import { InvoicesService } from './invoices.service.js';
import {
  BILLING_LIST_STATUSES,
  INVOICE_FROM,
  PAYMENT_FROM,
  RECEIVE_FROM,
} from './order-workflow.js';
import { OrdersRepository } from './orders.repository.js';

const PNBP_FIELDS = [
  'pnbpBarangAmount',
  'pnbpPengawasanAmount',
  'pnbpJasaPbmAmount',
  'pnbpAlatBeratAmount',
] as const;
const numberOf = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/**
 * Endpoint Finance per ORDER (dipakai frontend saat ini). Sejak ada tabel `invoices`,
 * setiap aksi diteruskan ke invoice-invoice order tersebut, dan status order mengikuti invoice.
 * Endpoint per invoice ada di InvoicesController (/billing/invoices).
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly invoices: InvoicesService,
    private readonly config: ConfigService,
  ) {}

  private today() {
    return toBusinessDate(new Date(), this.config.getOrThrow('APP_TIMEZONE'));
  }

  findAll() {
    return this.orders.list({ status: { in: [...BILLING_LIST_STATUSES] } });
  }

  /** Form "Proses Invoice" lama: satu invoice untuk customer order, total dihitung ulang server */
  async processInvoice(orderNo: string, body: unknown, user: AuthUser) {
    const payload = await validateFlexible(InvoiceCoreDto, body);
    const pnbpParts = PNBP_FIELDS.map((k) => numberOf(payload[k]) ?? 0);
    const pnbpAmount =
      numberOf(payload.totalPnbpReimbursement) ??
      pnbpParts.reduce((a, b) => a + b, 0);
    const subtotal =
      numberOf(payload.subtotalJasa) ?? numberOf(payload.subtotalInvoice);

    const invoice = await this.invoices.create(
      orderNo,
      {
        ...payload,
        billTo:
          typeof payload.billedTo === 'string' ? payload.billedTo : undefined,
        subtotal,
        includePph23: payload.includePph23 === true,
        pnbpAmount,
      },
      user,
      {
        allowedOrderStatuses: INVOICE_FROM,
        // Field form ikut disimpan di order seperti sebelumnya, nominal pajak memakai hitungan server
        orderChanges: {
          ...payload,
          subtotalJasa: undefined,
          totalPnbpReimbursement: pnbpAmount,
        },
      },
    );
    const order = await this.orders.getOrThrow(orderNo);
    await this.orders.update(order, {
      subtotalJasa: invoice.subtotal,
      subtotalInvoice: invoice.subtotal,
      ppnAmount: invoice.ppnAmount,
      pph23Amount: invoice.pph23Amount,
    });
    return this.orders.toResponse(await this.orders.getOrThrow(orderNo));
  }

  async markAsReceived(orderNo: string, dto: MarkReceivedDto, user: AuthUser) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertStatus(
      order.status,
      RECEIVE_FROM,
      orderNo,
      'dikonfirmasi diterima',
    );
    const active = await this.invoices.activeForOrder(order.id);
    for (const inv of active.filter((i) => i.status === 'Terkirim')) {
      await this.invoices.markReceived(
        inv.id,
        dto.receivedDate ?? this.today(),
        user,
      );
    }
    return this.orders.toResponse(await this.orders.getOrThrow(orderNo));
  }

  async confirmPayment(
    orderNo: string,
    dto: ConfirmPaymentDto,
    user: AuthUser,
  ) {
    const order = await this.orders.getOrThrow(orderNo);
    this.assertStatus(
      order.status,
      PAYMENT_FROM,
      orderNo,
      'dikonfirmasi lunas',
    );
    const active = await this.invoices.activeForOrder(order.id);
    for (const inv of active.filter((i) => i.status !== 'Lunas')) {
      await this.invoices.confirmPayment(
        inv.id,
        dto.paymentDate,
        dto.paymentNotes,
        user,
      );
    }
    return this.orders.toResponse(await this.orders.getOrThrow(orderNo));
  }

  private assertStatus(
    status: string,
    allowed: readonly string[],
    orderNo: string,
    action: string,
  ) {
    if (!allowed.includes(status)) {
      throw new ConflictException(
        `Order ${orderNo} berstatus "${status}" sehingga tidak dapat ${action}. Status yang diizinkan: ${allowed.join(', ')}.`,
      );
    }
  }
}
