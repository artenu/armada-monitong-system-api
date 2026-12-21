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
import { ApiData } from '../common/api-response.js';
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
  ReturnOrderDto,
  UpdateDsrDocsDto,
  UpdatePositionDto,
} from './dto/order.dto.js';
import { InvoicesService } from './invoices.service.js';
import { OperationalService } from './operational.service.js';
import { OrdersService } from './orders.service.js';
import { PnbpService } from './pnbp.service.js';
import {
  CombinableOrdersDto,
  InvoiceNumberCheckDto,
  InvoiceResponseDto,
  OrderPnbpResponseDto,
  PnbpQuoteResponseDto,
} from './dto/billing-response.dto.js';
import {
  OrderResponseDto,
  OrderTimelineEntryDto,
} from './dto/order-response.dto.js';

/** Body fleksibel: objek OrderItem/payload dari frontend (field baru otomatis tersimpan) */
const FLEXIBLE_BODY = {
  schema: { type: 'object', additionalProperties: true },
} as const;

@ApiTags('Orders (Sales)')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /**
   * Daftar semua order
   *
   * @remarks Bisa dibaca semua role (Dashboard dan Job Sales). Urut dari yang terbaru.
   */
  @ApiData([OrderResponseDto], 401)
  @Get()
  findAll() {
    return this.orders.findAll();
  }

  /** Detail satu order */
  @ApiData(OrderResponseDto, 401, 404)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.orders.findOne(id);
  }

  /**
   * Riwayat kejadian order
   *
   * @remarks Gabungan kejadian order dan invoice-nya, urut dari yang paling awal.
   */
  @ApiData([OrderTimelineEntryDto], 401, 404)
  @Get(':id/timeline')
  timeline(@Param('id') id: string) {
    return this.orders.timeline(id);
  }

  /**
   * Buat order baru
   *
   * @remarks Nomor job dibuat server dan statusnya "Draft Sales".
   */
  @ApiData(OrderResponseDto, 401, 422)
  @Post()
  @Roles('sales', 'sales_ops')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Sales order berhasil dibuat')
  create(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthUser) {
    return this.orders.create(body, user);
  }

  /**
   * Ubah order Draft
   *
   * @remarks Hanya untuk order "Draft Sales", atau order "Perlu Revisi" yang dikembalikan ke Sales
   * (semua data kecuali layanan; hasil Operasional tidak berubah). Field yang tidak dikirim tidak
   * berubah.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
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

  /**
   * Hapus order Draft
   *
   * @remarks Hanya untuk order "Draft Sales".
   */
  @ApiData(null, 401, 404, 409)
  @Delete(':id')
  @Roles('sales', 'sales_ops')
  @ResponseMessage('Draft order berhasil dihapus')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.orders.remove(id, user);
  }

  /**
   * Kirim order Draft ke Operasional
   *
   * @remarks Status menjadi "Operational"; setelah itu Sales tidak bisa mengubah order.
   */
  @ApiData(OrderResponseDto, 401, 404, 409)
  @Post(':id/send-to-ops')
  @HttpCode(200)
  @Roles('sales', 'sales_ops')
  @ResponseMessage('Order dikirim ke tim Operasional')
  sendToOps(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.orders.sendToOperational(id, user);
  }

  /**
   * Kirim balik order revisi ke Finance
   *
   * @remarks Hanya untuk order "Perlu Revisi" yang dikembalikan ke Sales. Status kembali "Siap
   * Ditagihkan". Bila perbaikannya membuat Operasional harus melengkapi sesuatu (mis. armada baru
   * tanpa Final DSR), status tetap "Perlu Revisi" dan `revisionTarget` menjadi "Operasional".
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
  @Post(':id/resubmit')
  @HttpCode(200)
  @Roles('sales', 'sales_ops')
  @ResponseMessage('Revisi order dikirim')
  resubmit(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.orders.resubmit(id, user);
  }
}

@ApiTags('Operational')
@ApiBearerAuth()
@Roles('operasional', 'sales_ops')
@Controller('operational/orders')
export class OperationalController {
  constructor(private readonly operational: OperationalService) {}

  /**
   * Daftar order di Operasional
   *
   * @remarks Semua order selain "Draft Sales", termasuk yang sudah di tahap Finance dan yang
   * dibatalkan.
   */
  @ApiData([OrderResponseDto], 401)
  @Get()
  findAll() {
    return this.operational.findAll();
  }

  /**
   * Simpan Update Ops
   *
   * @remarks Jadwal, dokumen, dan catatan lapangan. Lokasi armada tidak diubah di sini; pakai
   * endpoint position. Tanggal Completed tidak boleh lebih awal dari Commenced (kecuali RKBM).
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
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

  /**
   * Update lokasi armada
   *
   * @remarks Dipakai Dashboard dan Tracking Lokasi. Riwayat perpindahan disusun server. Ditolak
   * setelah order masuk tahap Finance.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
  @Put(':id/position')
  @ResponseMessage('Lokasi armada berhasil diperbarui')
  updatePosition(
    @Param('id') id: string,
    @Body() dto: UpdatePositionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.updatePosition(id, dto, user);
  }

  /**
   * Lengkapi dokumen DSR per pasangan armada
   *
   * @remarks Hanya setelah Selesai Muat/Bongkar. Angka Final DSR tidak berubah.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
  @Put(':id/dsr-docs')
  @ResponseMessage('Dokumen DSR berhasil disimpan')
  updateDsrDocs(
    @Param('id') id: string,
    @Body() dto: UpdateDsrDocsDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.operational.updateDsrDocs(id, dto, user);
  }

  /**
   * Selesaikan muat/bongkar dan teruskan ke Finance
   *
   * @remarks Status menjadi "Siap Ditagihkan". Dokumen wajib harus lengkap dan Final DSR wajib
   * diisi (opsional untuk RKBM). Juga dipakai untuk menyelesaikan order "Perlu Revisi" yang
   * dikembalikan ke Operasional.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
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

  /**
   * Batalkan order dengan alasan
   *
   * @remarks Hanya sebelum tahap Finance (Operational, Proses Muat, Selesai Muat) atau saat
   * dikembalikan Finance (Perlu Revisi). Data dan riwayat tetap tersimpan, tetapi order tidak bisa diproses lagi.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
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

  /**
   * Daftar order di tahap Finance
   *
   * @remarks Order berstatus "Siap Ditagihkan" sampai "Lunas", dan "Perlu Revisi".
   */
  @ApiData([OrderResponseDto], 401)
  @Get()
  findAll() {
    return this.billing.findAll();
  }

  /**
   * Kembalikan order untuk revisi
   *
   * @remarks Untuk order "Siap Ditagihkan" yang datanya salah. Status menjadi "Perlu Revisi" dan
   * order tidak bisa ditagih sampai tim tujuan mengirimnya kembali. 409 bila order masih punya
   * invoice aktif (batalkan dulu) atau sudah Lunas. Dokumen dan riwayat tetap tersimpan.
   * Target "Sales & Operasional": Sales memperbaiki dulu, lalu order otomatis ke Operasional.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
  @Post(':id/return')
  @HttpCode(200)
  @ResponseMessage('Order dikembalikan untuk revisi')
  returnForRevision(
    @Param('id') id: string,
    @Body() dto: ReturnOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.returnForRevision(id, dto, user);
  }

  /**
   * Rincian PNBP satu order
   *
   * @remarks Dihitung dari Master Tarif PNBP dengan tonase Final DSR (atau estimasi tonase bila
   * kosong). `billedIn` berisi invoice aktif yang sudah memuat PNBP, karena PNBP hanya ditagih
   * sekali per order.
   */
  @ApiData(OrderPnbpResponseDto, 401, 404)
  @Get(':id/pnbp')
  pnbpForOrder(@Param('id') id: string) {
    return this.pnbp.quoteForOrderNo(id);
  }

  /**
   * Order yang bisa digabung dengan order ini dalam satu invoice
   *
   * @remarks Hanya RKBM: customer, Mother Vessel, dan jenis RKBM
   * sama, status Siap Ditagihkan, belum punya invoice aktif. Order ini selalu di urutan pertama.
   * Nilai jasa dihitung dari tarif kontrak (sama dengan modal invoice), PNBP dari Master PNBP.
   */
  @ApiData(CombinableOrdersDto, 401, 404)
  @Get(':id/combinable')
  combinable(@Param('id') id: string) {
    return this.invoices.combinableFor(id);
  }

  /**
   * Daftar invoice satu order
   *
   * @remarks Termasuk invoice yang dibatalkan.
   */
  @ApiData([InvoiceResponseDto], 401)
  @Get(':id/invoices')
  listInvoices(@Param('id') id: string) {
    return this.invoices.list({ orderNo: id });
  }

  /**
   * Terbitkan invoice untuk order
   *
   * @remarks Satu order hanya satu invoice aktif (409 bila masih ada yang belum Batal). Wajib: `invoiceNo`,
   * `invoiceDate`, `invoiceDocUrl`, dan salah satu dari `items` (description, qty, unitPrice,
   * itemCode, unit) atau `subtotal`. Opsional: `dueDate`, `billTo`, `discount`,
   * `includePnbp`. PPN, PNBP, dan total dihitung server.
   */
  @ApiData(InvoiceResponseDto, 401, 404, 409, 422)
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

  /**
   * Terbitkan invoice (endpoint lama)
   *
   * @remarks Mengembalikan data order, bukan invoice. Untuk kode baru pakai POST
   * /billing/orders/{id}/invoices.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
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

  /**
   * Tandai invoice order diterima customer (endpoint lama)
   *
   * @remarks Menandai semua invoice order yang berstatus "Terkirim". Untuk satu invoice pakai
   * PATCH /billing/invoices/{id}/received.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
  @Patch(':id/received')
  @ResponseMessage('Invoice dikonfirmasi diterima customer')
  markAsReceived(
    @Param('id') id: string,
    @Body() dto: MarkReceivedDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.billing.markAsReceived(id, dto, user);
  }

  /**
   * Konfirmasi pembayaran order (endpoint lama)
   *
   * @remarks Melunasi semua invoice aktif milik order. Untuk satu invoice pakai POST
   * /billing/invoices/{id}/payment.
   */
  @ApiData(OrderResponseDto, 401, 404, 409, 422)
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

  /**
   * Daftar invoice
   *
   * @remarks Bisa disaring dengan `orderNo` dan `status` (Terkirim, Diterima, Lunas, Batal).
   */
  @ApiData([InvoiceResponseDto], 401)
  @Get()
  findAll(
    @Query('orderNo') orderNo?: string,
    @Query('status') status?: string,
  ) {
    return this.invoices.list({ orderNo, status });
  }

  /**
   * Terbitkan satu invoice untuk beberapa order (invoice gabungan)
   *
   * @remarks Keputusan Finance 17 Des 2026: order RKBM (bukan Kepabeanan) dengan customer, Mother
   * Vessel, dan jenis RKBM sama boleh ditagih dalam satu invoice. Wajib: `orderNos`
   * (minimal 2, order pertama = order utama), `invoiceNo`, `invoiceDate`, `invoiceDocUrl`.
   * Opsional: `dueDate`, `billTo`, `includePnbp` (default true), `invoiceDocName`. Nilai jasa per
   * order dihitung server dari tarif kontrak; PPN dari total (dibagi per order); PNBP dijumlahkan;
   * tanpa PPh 23. Diterima, Lunas, dan Batal berlaku untuk semua order di invoice ini.
   */
  @ApiData(InvoiceResponseDto, 401, 404, 409, 422)
  @Post('combined')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Invoice gabungan berhasil diterbitkan')
  createCombined(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.createCombined(body, user);
  }

  /**
   * Cek apakah nomor invoice masih tersedia
   *
   * @remarks Huruf besar/kecil dianggap sama.
   */
  @ApiData(InvoiceNumberCheckDto, 401)
  @Get('check-number')
  checkNumber(@Query('invoiceNo') invoiceNo: string) {
    return this.invoices.checkNumber(invoiceNo);
  }

  /** Detail satu invoice */
  @ApiData(InvoiceResponseDto, 401, 404)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.invoices.findOne(id);
  }

  /**
   * Tandai invoice diterima customer
   *
   * @remarks Hanya untuk invoice "Terkirim". Tanpa `receivedDate`, tanggal hari ini dipakai.
   */
  @ApiData(InvoiceResponseDto, 401, 404, 409, 422)
  @Patch(':id/received')
  @ResponseMessage('Invoice dikonfirmasi diterima customer')
  markReceived(
    @Param('id') id: string,
    @Body() dto: MarkReceivedDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.markReceived(id, dto.receivedDate, user);
  }

  /**
   * Konfirmasi pembayaran invoice
   *
   * @remarks Hanya untuk invoice "Terkirim" atau "Diterima". Order menjadi "Lunas" setelah semua
   * invoice aktifnya lunas.
   */
  @ApiData(InvoiceResponseDto, 401, 404, 409, 422)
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

  /**
   * Batalkan invoice dengan alasan
   *
   * @remarks Hanya untuk invoice "Terkirim" atau "Diterima". Nomor invoice bisa dipakai lagi.
   */
  @ApiData(InvoiceResponseDto, 401, 404, 409, 422)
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

  /**
   * Estimasi PNBP untuk form order
   *
   * @remarks Dihitung dari Master Tarif PNBP; tidak menyimpan apa pun.
   */
  @ApiData(PnbpQuoteResponseDto, 401, 422)
  @Post('quote')
  @HttpCode(200)
  quote(@Body() dto: PnbpQuoteDto) {
    return this.pnbp.quote(PnbpService.inputOfDto(dto));
  }
}
