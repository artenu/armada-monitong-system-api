import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApiData } from '../common/api-response.js';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ResponseMessage } from '../common/response.interceptor.js';
import { CurrentUser, Public } from './auth.decorators.js';
import type { AuthUser } from './auth-user.js';
import { AuthService, type SessionResult } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { FILES_COOKIE, FILES_COOKIE_PATH } from './session-auth.service.js';
import {
  ACCOUNT_THROTTLER,
  LOGIN_LIMIT_PER_ACCOUNT,
  LOGIN_LIMIT_PER_IP,
  loginAccountTracker,
  REFRESH_LIMIT_PER_IP,
  THROTTLE_TTL_MS,
} from './throttle.js';
import { AuthUserDto, SessionResponseDto } from './dto/session-response.dto.js';

export const REFRESH_COOKIE = 'armada_refresh';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Login dengan email dan password
   *
   * @remarks Access token ada di `data.token`; refresh token dikirim sebagai cookie httpOnly.
   * Percobaan login dibatasi per IP dan per akun.
   */
  @ApiData(SessionResponseDto, 401, 403, 422, 429)
  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({
    default: { limit: LOGIN_LIMIT_PER_IP, ttl: THROTTLE_TTL_MS },
    [ACCOUNT_THROTTLER]: {
      limit: LOGIN_LIMIT_PER_ACCOUNT,
      ttl: THROTTLE_TTL_MS,
      getTracker: loginAccountTracker,
    },
  })
  @ResponseMessage('Login berhasil')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withCookie(
      res,
      await this.auth.login(dto, req.headers['user-agent']),
    );
  }

  /**
   * Perbarui sesi dari cookie refresh token
   *
   * @remarks Dipanggil frontend saat aplikasi dimuat dan saat menerima 401. Refresh token
   * diganti setiap kali dipakai.
   */
  @ApiData(SessionResponseDto, 401, 429)
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: REFRESH_LIMIT_PER_IP, ttl: THROTTLE_TTL_MS } })
  @SkipThrottle({ [ACCOUNT_THROTTLER]: true })
  @ResponseMessage('Sesi diperbarui')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const session = await this.auth.refresh(
        req.cookies?.[REFRESH_COOKIE] as string | undefined,
        req.headers['user-agent'],
      );
      return this.withCookie(res, session);
    } catch (err) {
      this.clearCookie(res);
      throw err;
    }
  }

  /** Logout dari perangkat ini */
  @ApiData(null)
  @Public()
  @Post('logout')
  @HttpCode(200)
  @ResponseMessage('Logout berhasil')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE] as string | undefined);
    this.clearCookie(res);
    return null;
  }

  /**
   * Logout dari semua perangkat
   *
   * @remarks Semua sesi user ini langsung tidak berlaku.
   */
  @ApiData(null, 401)
  @ApiBearerAuth()
  @Post('logout-all')
  @HttpCode(200)
  @ResponseMessage('Semua sesi telah diakhiri')
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logoutAll(user);
    this.clearCookie(res);
    return null;
  }

  /** Data user yang sedang login */
  @ApiData(AuthUserDto, 401)
  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  private withCookie(res: Response, session: SessionResult) {
    const secure = this.config.get<boolean>('COOKIE_SECURE') ?? true;
    // Urutan penting: cookie refresh di header Set-Cookie pertama
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: this.refreshTokens.ttlMs,
    });
    // Lax (bukan Strict): link dokumen yang diklik dari aplikasi lain (mis. chat)
    // tetap terbuka bagi user yang sudah login. Hanya untuk GET berkas, aman dari CSRF.
    res.cookie(FILES_COOKIE, session.filesToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: FILES_COOKIE_PATH,
      maxAge: this.refreshTokens.ttlMs,
    });
    const { refreshToken: _refresh, filesToken: _files, ...body } = session;
    return body;
  }

  private clearCookie(res: Response) {
    res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
    res.clearCookie(FILES_COOKIE, { path: FILES_COOKIE_PATH });
  }
}
