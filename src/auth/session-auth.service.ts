import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from './auth-user.js';
import { RefreshTokenService } from './refresh-token.service.js';

export const SESSION_ENDED_MESSAGE = 'Sesi berakhir. Silakan login kembali.';

/** Cookie akses berkas: hanya dikirim browser ke /uploads/* (iframe, gambar, link) */
export const FILES_COOKIE = 'armada_files';
export const FILES_COOKIE_PATH = '/uploads';

/**
 * Audience token cookie berkas (/uploads). Access token API tidak punya `aud`,
 * jadi kedua jenis token tidak bisa saling dipakai.
 */
const FILES_AUDIENCE = 'files';

export type TokenKind = 'access' | 'files';

export interface AuthenticatedSession {
  user: AuthUser;
  sessionId: string;
}

/**
 * Satu-satunya tempat sesi login divalidasi, dipakai JwtAuthGuard (API) dan
 * pemeriksa akses berkas /uploads:
 * 1. tanda tangan & masa berlaku token (JWT) dicek,
 * 2. sesi login (`sid`) harus masih aktif di database: logout, ganti password,
 *    atau "logout semua perangkat" langsung berlaku tanpa menunggu token kedaluwarsa,
 * 3. user dimuat ulang dari database: akun yang dinonaktifkan atau diubah
 *    role-nya langsung berlaku.
 */
@Injectable()
export class SessionAuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly sessions: RefreshTokenService,
  ) {}

  /**
   * Token cookie berkas: berlaku selama sesi refresh token. Aman walau panjang,
   * karena sesi & status user tetap dicek di database pada setiap permintaan.
   */
  signFilesToken(userId: string, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, sid: sessionId },
      {
        audience: FILES_AUDIENCE,
        expiresIn: Math.floor(this.sessions.ttlMs / 1000),
      },
    );
  }

  async authenticate(
    token: string | undefined,
    kind: TokenKind,
  ): Promise<AuthenticatedSession> {
    if (!token) {
      throw new UnauthorizedException();
    }

    let payload: { sub?: unknown; sid?: unknown; aud?: unknown };
    try {
      payload = await this.jwt.verifyAsync(
        token,
        kind === 'files' ? { audience: FILES_AUDIENCE } : undefined,
      );
    } catch {
      throw new UnauthorizedException();
    }
    // Token berkas (umur panjang) tidak boleh dipakai sebagai access token API
    if (kind === 'access' && payload.aud !== undefined) {
      throw new UnauthorizedException();
    }
    const { sub: userId, sid: sessionId } = payload;
    if (typeof userId !== 'string' || typeof sessionId !== 'string') {
      throw new UnauthorizedException();
    }

    const [user, sessionActive] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department: true,
          status: true,
        },
      }),
      this.sessions.isActive(userId, sessionId),
    ]);
    if (!user || user.status !== 'Aktif') {
      throw new UnauthorizedException(
        'Akun tidak aktif. Hubungi administrator.',
      );
    }
    if (!sessionActive) {
      throw new UnauthorizedException(SESSION_ENDED_MESSAGE);
    }

    const { status: _status, ...authUser } = user;
    return { user: authUser, sessionId };
  }
}
