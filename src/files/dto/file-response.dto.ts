import { ApiProperty } from '@nestjs/swagger';

export class UploadedFileDto {
  @ApiProperty({
    type: String,
    example: '/uploads/7f3c9a52-6c1e-4a55-9a1b-0d5f0f6f2b11.pdf',
  })
  url!: string;

  @ApiProperty({
    type: String,
    description: 'Nama asli berkas',
    example: 'Draft Survey.pdf',
  })
  name!: string;

  @ApiProperty({ type: Number, description: 'Ukuran (byte)', example: 245760 })
  size!: number;
}
