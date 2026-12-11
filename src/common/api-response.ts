import { applyDecorators, RequestMethod, type Type } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
} from '@nestjs/common/constants.js';
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { RESPONSE_MESSAGE_KEY } from './response.interceptor.js';

/** Satu field yang salah isi */
export class FieldErrorDto {
  @ApiProperty({ type: String, example: 'reason' })
  field!: string;

  @ApiProperty({
    type: String,
    example: 'Keterangan pembatalan minimal 5 karakter',
  })
  message!: string;
}

/** Format semua response error (lihat HttpExceptionFilter) */
export class ErrorResponseDto {
  @ApiProperty({ type: Boolean, enum: [false], example: false })
  success!: false;

  @ApiProperty({ type: String, example: 'Validasi gagal' })
  message!: string;

  @ApiPropertyOptional({
    type: [FieldErrorDto],
    description: 'Hanya ada bila error terkait field tertentu',
  })
  errors?: FieldErrorDto[];
}

const ERROR_DESCRIPTIONS = {
  401: 'Belum login, sesi berakhir, atau email/password salah',
  403: 'Role tidak memiliki akses, atau akun dinonaktifkan',
  404: 'Data tidak ditemukan',
  409: 'Bentrok dengan kondisi data saat ini (mis. status order tidak sesuai, data sudah dipakai)',
  413: 'Ukuran berkas melebihi batas',
  422: 'Validasi gagal; rincian per field di `errors`',
  429: 'Terlalu banyak percobaan',
  503: 'Database tidak dapat dihubungi',
} as const;

export type ApiErrorStatus = keyof typeof ERROR_DESCRIPTIONS;

/** Dokumentasikan response error dengan format seragam { success: false, message, errors? } */
export const ApiErrors = (...statuses: ApiErrorStatus[]) =>
  applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: ERROR_DESCRIPTIONS[status],
        type: ErrorResponseDto,
      }),
    ),
  );

const dataSchema = (data: Type | [Type] | null) => {
  if (data === null) {
    return { type: 'object', nullable: true, example: null };
  }
  return Array.isArray(data)
    ? { type: 'array', items: { $ref: getSchemaPath(data[0]) } }
    : { $ref: getSchemaPath(data) };
};

/**
 * Dokumentasikan response sukses sesuai ResponseInterceptor: { success, message, data }.
 *
 * - `@ApiData(OrderResponseDto)`: data berupa objek
 * - `@ApiData([OrderResponseDto])`: data berupa daftar
 * - `@ApiData(null)`: data selalu null
 *
 * Harus ditulis PALING ATAS (sebelum @Get/@Post): status dan pesannya dibaca dari @HttpCode dan
 * @ResponseMessage, sedangkan decorator dijalankan dari bawah ke atas.
 */
export const ApiData =
  (data: Type | [Type] | null, ...errors: ApiErrorStatus[]): MethodDecorator =>
  (target, key, descriptor) => {
    const handler = descriptor.value as object;
    const method = Reflect.getMetadata(METHOD_METADATA, handler) as
      RequestMethod | undefined;
    if (method === undefined) {
      throw new Error(
        `@ApiData di ${target.constructor.name}.${String(key)} harus ditulis di atas @Get/@Post/@Put/@Patch/@Delete`,
      );
    }
    const status =
      (Reflect.getMetadata(HTTP_CODE_METADATA, handler) as
        number | undefined) ?? (method === RequestMethod.POST ? 201 : 200);
    const message =
      (Reflect.getMetadata(RESPONSE_MESSAGE_KEY, handler) as
        string | undefined) ?? 'OK';
    const model = Array.isArray(data) ? data[0] : data;

    applyDecorators(
      ...(model ? [ApiExtraModels(model)] : []),
      ApiResponse({
        status,
        description: message,
        schema: {
          type: 'object',
          required: ['success', 'message', 'data'],
          properties: {
            success: { type: 'boolean', enum: [true], example: true },
            message: { type: 'string', example: message },
            data: dataSchema(data),
          },
        },
      }),
      ApiErrors(...errors),
    )(target, key, descriptor);
  };
