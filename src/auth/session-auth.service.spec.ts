import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RefreshTokenService } from './refresh-token.service.js';
import {
  SESSION_ENDED_MESSAGE,
  SessionAuthService,
} from './session-auth.service.js';

const jwt = new JwtService({
  secret: 'test-secret-yang-cukup-panjang-32b!!',
  signOptions: { expiresIn: '15m', algorithm: 'HS256' },
  verifyOptions: { algorithms: ['HS256'] },
});
const USER = {
  id: 'u1',
  name: 'Ops',
  email: 'ops@armada.local',
  role: 'operasional',
  department: 'Operasional',
  status: 'Aktif',
};
const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;

describe('SessionAuthService (token cookie berkas /uploads)', () => {
  const findUnique = vi.fn();
  const isActive = vi.fn();
  const service = new SessionAuthService(
    jwt,
    { user: { findUnique } } as unknown as PrismaService,
    { isActive, ttlMs: SEVEN_DAYS_MS } as unknown as RefreshTokenService,
  );

  beforeEach(() => {
    findUnique.mockResolvedValue(USER);
    isActive.mockResolvedValue(true);
  });
  afterEach(() => vi.resetAllMocks());

  it('token berkas berlaku selama sesi refresh token, bukan 15 menit', async () => {
    const token = await service.signFilesToken('u1', 's1');
    const { exp, iat } = jwt.decode<{ exp: number; iat: number }>(token);
    expect(exp - iat).toBe(SEVEN_DAYS_MS / 1000);
  });

  it('meloloskan token berkas dengan sesi aktif', async () => {
    const token = await service.signFilesToken('u1', 's1');
    const { status: _status, ...authUser } = USER;
    await expect(service.authenticate(token, 'files')).resolves.toEqual({
      user: authUser,
      sessionId: 's1',
    });
    expect(isActive).toHaveBeenCalledWith('u1', 's1');
  });

  it('menolak access token API dipakai sebagai cookie berkas', async () => {
    const access = await jwt.signAsync({ sub: 'u1', sid: 's1' });
    await expect(service.authenticate(access, 'files')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('menolak tanpa cookie', async () => {
    await expect(service.authenticate(undefined, 'files')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('menolak setelah logout (sesi dicabut)', async () => {
    isActive.mockResolvedValue(false);
    const token = await service.signFilesToken('u1', 's1');
    await expect(service.authenticate(token, 'files')).rejects.toThrow(
      SESSION_ENDED_MESSAGE,
    );
  });

  it('menolak akun nonaktif', async () => {
    findUnique.mockResolvedValue({ ...USER, status: 'Nonaktif' });
    const token = await service.signFilesToken('u1', 's1');
    await expect(service.authenticate(token, 'files')).rejects.toThrow(
      'Akun tidak aktif',
    );
  });
});
