import {
  Controller,
  Post,
  UnprocessableEntityException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { ApiData } from '../common/api-response.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth-user.js';
import { ResponseMessage } from '../common/response.interceptor.js';
import { FilesService } from './files.service.js';
import { UploadedFileDto } from './dto/file-response.dto.js';

@ApiTags('Files')
@ApiBearerAuth()
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  /**
   * Unggah satu berkas
   *
   * @remarks Kirim sebagai multipart/form-data di field `file`. Simpan `data.url` dari response
   * ke field dokumen di order, invoice, atau master data.
   */
  @ApiData(UploadedFileDto, 401, 413, 422)
  @Post()
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ResponseMessage('Berkas berhasil diunggah')
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new UnprocessableEntityException({
        message: 'Berkas wajib dipilih',
        errors: [{ field: 'file', message: 'Berkas wajib dipilih' }],
      });
    }
    return this.files.register(file, user);
  }
}
