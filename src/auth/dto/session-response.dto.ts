import { ApiProperty } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import type { AuthUser } from '../auth-user.js';
import type { SessionResult } from '../auth.service.js';

export class AuthUserDto implements AuthUser {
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
}

/** Refresh token & token berkas tidak ada di body: dikirim sebagai cookie httpOnly */
export class SessionResponseDto implements Omit<
  SessionResult,
  'refreshToken' | 'filesToken'
> {
  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto;

  @ApiProperty({
    type: String,
    description: 'Access token (JWT) untuk header Authorization: Bearer',
  })
  token!: string;

  @ApiProperty({ type: String, example: '15m' })
  expiresIn!: string;
}
