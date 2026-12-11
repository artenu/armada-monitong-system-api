import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { ApiData } from '../common/api-response.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { ResponseMessage } from '../common/response.interceptor.js';
import { MasterService } from './master.service.js';
import {
  ContractRateResponseDto,
  MasterItemResponseDto,
  MasterResourcesDto,
  PnbpRateResponseDto,
} from './dto/master-response.dto.js';

const FLEXIBLE_BODY = {
  schema: { type: 'object', additionalProperties: true },
} as const;

/*
 * Catatan urutan route: controller dengan path statis (contract-rates, pnbp-rates)
 * didaftarkan SEBELUM `master/:resource` di MasterModule, agar tidak tertangkap sebagai resource.
 * Baca: semua user login (dropdown form). Tulis: admin.
 */

@ApiTags('Master Data')
@ApiBearerAuth()
@Controller('master/contract-rates')
export class ContractRatesController {
  constructor(private readonly master: MasterService) {}

  /** Daftar tarif kontrak customer */
  @ApiData([ContractRateResponseDto], 401)
  @Get()
  findAll() {
    return this.master.findContractRates();
  }

  /**
   * Tambah atau ubah tarif kontrak
   *
   * @remarks Tanpa `id` (atau `id` belum ada) = tambah; `id` yang sudah ada = ubah. Ditolak bila
   * ada tarif aktif lain dengan customer, layanan, End Customer, dan lokasi yang sama.
   */
  @ApiData(ContractRateResponseDto, 401, 409, 422)
  @Post()
  @HttpCode(200)
  @Roles('admin')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Tarif kontrak berhasil disimpan')
  save(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthUser) {
    return this.master.saveContractRate(body, user);
  }

  /** Hapus tarif kontrak */
  @ApiData(null, 401, 404)
  @Delete(':id')
  @Roles('admin')
  @ResponseMessage('Tarif kontrak berhasil dihapus')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.master.deleteContractRate(id, user);
  }
}

@ApiTags('Master Data')
@ApiBearerAuth()
@Controller('master/pnbp-rates')
export class PnbpRatesController {
  constructor(private readonly master: MasterService) {}

  /** Daftar tarif PNBP per pelabuhan */
  @ApiData([PnbpRateResponseDto], 401)
  @Get()
  findAll() {
    return this.master.findPnbpRates();
  }

  /**
   * Tambah atau ubah tarif PNBP
   *
   * @remarks Tanpa `id` (atau `id` belum ada) = tambah; `id` yang sudah ada = ubah.
   */
  @ApiData(PnbpRateResponseDto, 401, 422)
  @Post()
  @HttpCode(200)
  @Roles('admin')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Tarif PNBP berhasil disimpan')
  save(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthUser) {
    return this.master.savePnbpRate(body, user);
  }

  /** Hapus tarif PNBP */
  @ApiData(null, 401, 404)
  @Delete(':id')
  @Roles('admin')
  @ResponseMessage('Tarif PNBP berhasil dihapus')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.master.deletePnbpRate(id, user);
  }
}

@ApiTags('Master Data')
@ApiBearerAuth()
@Controller('master')
export class MasterController {
  constructor(private readonly master: MasterService) {}

  /**
   * Semua jenis master data sekaligus
   *
   * @remarks Dikelompokkan per jenis: customer, tug-boat, barge, vessel, lokasi, drop-point,
   * pol, pod, agen.
   */
  @ApiData(MasterResourcesDto, 401)
  @Get()
  findAllResources() {
    return this.master.findAllResources();
  }

  /**
   * Daftar master data satu jenis
   *
   * @remarks Nilai `resource`: customer, tug-boat, barge, vessel, lokasi, drop-point, pol, pod,
   * agen.
   */
  @ApiData([MasterItemResponseDto], 401, 404)
  @Get(':resource')
  findItems(@Param('resource') resource: string) {
    return this.master.findItems(resource);
  }

  /**
   * Tambah atau ubah master data
   *
   * @remarks Admin dan direktur bisa menambah dan mengubah. Sales dan Operasional hanya bisa
   * menambah: ID dan kode dibuat server, dan bila namanya sudah ada, data yang ada dikembalikan.
   */
  @ApiData(MasterItemResponseDto, 401, 404, 409, 422)
  @Post(':resource')
  @HttpCode(200)
  @Roles('admin', 'sales', 'sales_ops', 'operasional')
  @ApiBody(FLEXIBLE_BODY)
  @ResponseMessage('Data master berhasil disimpan')
  save(
    @Param('resource') resource: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.master.saveItem(resource, body, user);
  }

  /**
   * Hapus master data
   *
   * @remarks Ditolak bila masih dipakai order atau tarif kontrak; ubah statusnya menjadi
   * Nonaktif.
   */
  @ApiData(null, 401, 404, 409)
  @Delete(':resource/:id')
  @Roles('admin')
  @ResponseMessage('Data master berhasil dihapus')
  remove(
    @Param('resource') resource: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.master.deleteItem(resource, id, user);
  }
}
