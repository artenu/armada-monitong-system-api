import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { ResponseMessage } from '../common/response.interceptor.js';
import { BillingService } from './billing.service.js';
import {
  CancelInvoiceDto,
  CancelOrderDto,
  CompleteOperationDto,
  ConfirmPaymentDto,
  MarkReceivedDto,
  PnbpQuoteDto,
  UpdateDsrDocsDto,
  UpdatePositionDto,
} from './dto/order.dto.js';
import { InvoicesService } from './invoices.service.js';
import { OperationalService } from './operational.service.js';
import { OrdersService } from './orders.service.js';
import { PnbpService } from './pnbp.service.js';

/** Body fleksibel: objek OrderItem/payload dari frontend (field baru otomatis tersimpan) */
const FLEXIBLE_BODY = {
  schema: { type: 'object', additionalProperties: true },
} as const;

@ApiTags('Orders (Sales)')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** Semua role yang login boleh membaca (dipakai Dashboard & halaman Jobs) */
  @Get()
  findAll() {
    return this.orders.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.orders.findOne(id);
  }

  /** Riwayat kejadian order (audit log order + invoice-nya), urut dari yang paling awal */
  @Get(':id/timeline')
  timeline(@Param('id') id: string) {
    return this.orders.timeline(id);
  }

  @Post()
  @Roles('sales', 'sales_ops')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Sales order berhasil dibuat')
  create(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthUser) {
    return this.orders.create(body, user);
  }

  @Put(':id')
  @Roles('sales', 'sales_ops')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Sales order berhasil diperbarui')
  update(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.update(id, body, user);
  }

  @Delete(':id')
  @Roles('sales', 'sales_ops')
  @ResponseMessage('Draft order berhasil dihapus')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.orders.remove(id, user);
  }

  @Post(':id/send-to-ops')
  @HttpCode(200)
  @Roles('sales', 'sales_ops')
  @ResponseMessage('Order dikirim ke tim Operasional')
  sendToOps(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.orders.sendToOperational(id, user);
  }
}

@ApiTags('Operational')
@ApiBearerAuth()
@Roles('operasional', 'sales_ops')
@Controller('operational/orders')
export class OperationalController {
  constructor(private readonly operational: OperationalService) {}

  @Get()
  findAll() {
    return this.operational.findAll();
  }

  @Put(':id')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Data operasional berhasil disimpan')
  update(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.update(id, body, user);
  }

  /** Update lokasi armada dari Dashboard / Tracking Lokasi (Update Ops tidak mengubah lokasi) */
  @Put(':id/position')
  @ResponseMessage('Lokasi armada berhasil diperbarui')
  updatePosition(
    @Param('id') id: string,
    @Body() dto: UpdatePositionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.updatePosition(id, dto, user);
  }

  /** Lengkapi dokumen DSR per pasangan armada setelah Selesai Muat/Bongkar (angka DSR terkunci) */
  @Put(':id/dsr-docs')
  @ResponseMessage('Dokumen DSR berhasil disimpan')
  updateDsrDocs(
    @Param('id') id: string,
    @Body() dto: UpdateDsrDocsDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.updateDsrDocs(id, dto, user);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @ResponseMessage('Operasional selesai, order siap ditagihkan')
  complete(
    @Param('id') id: string,
    @Body() dto: CompleteOperationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.complete(id, dto, user);
  }

  /** Batalkan order (sebelum tahap Finance) dengan kategori + keterangan wajib */
  @Post(':id/cancel')
  @HttpCode(200)
  @ResponseMessage('Order dibatalkan')
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.cancel(id, dto, user);
  }
}

@ApiTags('Billing')
@ApiBearerAuth()
@Roles('finance')
@Controller('billing/orders')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly invoices: InvoicesService,
    private readonly pnbp: PnbpService,
  ) {}

  @Get()
  findAll() {
    return this.billing.findAll();
  }

  /**
   * Rincian PNBP order dari Master Data Tarif PNBP (tonase = Final DSR). `billedIn` = invoice
   * aktif yang sudah memuat PNBP (PNBP hanya ditagih sekali per order).
   */
  @Get(':id/pnbp')
  pnbpForOrder(@Param('id') id: string) {
    return this.pnbp.quoteForOrderNo(id);
  }

  /** Semua invoice milik satu order */
  @Get(':id/invoices')
  listInvoices(@Param('id') id: string) {
    return this.invoices.list({ orderNo: id });
  }

  /**
   * Terbitkan invoice baru untuk order (boleh lebih dari satu, ke pihak berbeda).
   * Body: { invoiceNo, invoiceDate, dueDate?, billTo?, items?: [{ itemCode?, description, qty, unit?, unitPrice }],
   *         subtotal? (bila tanpa items), discount?, includePph23?, pnbpAmount?, ...field lain }
   */
  @Post(':id/invoices')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Invoice berhasil diterbitkan')
  createInvoice(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.create(id, body, user);
  }

  @Post(':id/invoice')
  @HttpCode(200)
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Invoice berhasil diterbitkan')
  processInvoice(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.billing.processInvoice(id, body, user);
  }

  @Patch(':id/received')
  @ResponseMessage('Invoice dikonfirmasi diterima customer')
  markAsReceived(
    @Param('id') id: string,
    @Body() dto: MarkReceivedDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.billing.markAsReceived(id, dto, user);
  }

  @Post(':id/payment')
  @HttpCode(200)
  @ResponseMessage('Pembayaran dikonfirmasi lunas')
  confirmPayment(
    @Param('id') id: string,
    @Body() dto: ConfirmPaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.billing.confirmPayment(id, dto, user);
  }
}

@ApiTags('Invoices (Finance)')
@ApiBearerAuth()
@Roles('finance')
@Controller('billing/invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  findAll(
    @Query('orderNo') orderNo?: string,
    @Query('status') status?: string,
  ) {
    return this.invoices.list({ orderNo, status });
  }

  /** Cek nomor invoice manual sebelum disimpan: { available, message } */
  @Get('check-number')
  checkNumber(@Query('invoiceNo') invoiceNo: string) {
    return this.invoices.checkNumber(invoiceNo);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.invoices.findOne(id);
  }

  @Patch(':id/received')
  @ResponseMessage('Invoice dikonfirmasi diterima customer')
  markReceived(
    @Param('id') id: string,
    @Body() dto: MarkReceivedDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.markReceived(id, dto.receivedDate, user);
  }

  @Post(':id/payment')
  @HttpCode(200)
  @ResponseMessage('Pembayaran dikonfirmasi lunas')
  confirmPayment(
    @Param('id') id: string,
    @Body() dto: ConfirmPaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.confirmPayment(
      id,
      dto.paymentDate,
      dto.paymentNotes,
      user,
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ResponseMessage('Invoice dibatalkan')
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelInvoiceDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.cancel(id, dto.reason, user);
  }
}

@ApiTags('Billing')
@ApiBearerAuth()
@Roles('sales', 'sales_ops', 'finance')
@Controller('billing/pnbp')
export class PnbpController {
  constructor(private readonly pnbp: PnbpService) {}

  /** Estimasi PNBP untuk form order (Sales) dari Master Data Tarif PNBP */
  @Post('quote')
  @HttpCode(200)
  quote(@Body() dto: PnbpQuoteDto) {
    return this.pnbp.quote(PnbpService.inputOfDto(dto));
  }
}
