import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ActiveStatus, UserRole } from '../../generated/prisma/client.js';
import type { ManagedUserResponse } from '../users.service.js';

export class UserResponseDto implements ManagedUserResponse {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, example: 'Staf Sales' })
  name!: string;

  @ApiProperty({ type: String, example: 'sales@armada.local' })
  email!: string;

  @ApiProperty({ enum: UserRole, example: 'sales' })
  role!: UserRole;

  @ApiProperty({ type: String, example: 'Divisi Komersial & Sales' })
  department!: string;

  @ApiProperty({ type: String, description: 'String kosong bila belum diisi' })
  phone!: string;

  @ApiProperty({ enum: ActiveStatus, example: 'Aktif' })
  status!: ActiveStatus;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-10' })
  createdAt!: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Teks siap tampil; tidak ada bila user belum pernah login',
  })
  lastLogin?: string;
}
