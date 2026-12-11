import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApiData } from '../common/api-response.js';
import {
  CurrentSessionId,
  CurrentUser,
  Roles,
} from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { ResponseMessage } from '../common/response.interceptor.js';
import { CreateUserDto, UpdateUserDto } from './dto/user.dto.js';
import { UsersService } from './users.service.js';
import { UserResponseDto } from './dto/user-response.dto.js';

@ApiTags('Users')
@ApiBearerAuth()
@Roles('admin')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /**
   * Daftar semua user
   *
   * @remarks Urut dari yang terbaru dibuat.
   */
  @ApiData([UserResponseDto], 401)
  @Get()
  findAll() {
    return this.users.findAll();
  }

  /** Detail satu user */
  @ApiData(UserResponseDto, 401, 404)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.users.findOne(id);
  }

  /**
   * Tambah user baru
   *
   * @remarks Email harus unik. Departemen yang kosong diisi otomatis sesuai role.
   */
  @ApiData(UserResponseDto, 401, 409, 422)
  @Post()
  @ResponseMessage('User berhasil ditambahkan')
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: AuthUser) {
    return this.users.create(dto, actor);
  }

  /**
   * Ubah data user
   *
   * @remarks Password yang tidak dikirim tidak berubah. Mengganti password atau menonaktifkan
   * akun mengakhiri sesi user tersebut. Admin tidak bisa mengubah role atau menonaktifkan
   * akunnya sendiri.
   */
  @ApiData(UserResponseDto, 401, 404, 409, 422)
  @Put(':id')
  @ResponseMessage('User berhasil diperbarui')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: AuthUser,
    @CurrentSessionId() sessionId: string,
  ) {
    return this.users.update(id, dto, actor, sessionId);
  }

  /**
   * Aktifkan atau nonaktifkan user
   *
   * @remarks Status dibalik dari kondisi sekarang, tanpa body. Menonaktifkan user mengakhiri
   * semua sesinya.
   */
  @ApiData(UserResponseDto, 401, 404, 409)
  @Patch(':id/status')
  @ResponseMessage('Status user diperbarui')
  toggleStatus(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    return this.users.toggleStatus(id, actor);
  }

  /**
   * Hapus user
   *
   * @remarks Ditolak untuk akun sendiri dan untuk admin aktif terakhir.
   */
  @ApiData(null, 401, 404, 409)
  @Delete(':id')
  @ResponseMessage('User berhasil dihapus')
  remove(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    return this.users.remove(id, actor);
  }
}
