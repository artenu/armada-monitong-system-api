import { UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { SessionAuthService } from '../auth/session-auth.service.js';
import { uploadsAccess } from './uploads-access.js';

const fakeRes = () => {
  const headers: Record<string, string> = {
    'x-frame-options': 'SAMEORIGIN',
  };
  const res = {
    headers,
    statusCode: 200,
    body: undefined as unknown,
    setHeader: (k: string, v: string) => ((headers[k.toLowerCase()] = v), res),
    removeHeader: (k: string) => delete headers[k.toLowerCase()],
    status: (code: number) => ((res.statusCode = code), res),
    type: (t: string) => ((headers['content-type'] = t), res),
    send: (b: unknown) => ((res.body = b), res),
  };
  return res;
};

describe('uploadsAccess', () => {
  const authenticate = vi.fn();
  const handler = uploadsAccess(
    { authenticate } as unknown as SessionAuthService,
    ['https://ams.armada.co.id'],
  );

  const run = async (cookies: Record<string, string> = {}) => {
    const res = fakeRes();
    const next = vi.fn();
    handler(
      { cookies } as unknown as Request,
      res as unknown as Response,
      next,
    );
    await vi.waitFor(() => {
      if (!next.mock.calls.length && res.body === undefined) {
        throw new Error('belum selesai');
      }
    });
    return { res, next };
  };

  afterEach(() => vi.resetAllMocks());

  it('tanpa login -> 401, berkas tidak disajikan', async () => {
    authenticate.mockRejectedValue(new UnauthorizedException());
    const { res, next } = await run();
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(authenticate).toHaveBeenCalledWith(undefined, 'files');
  });

  it('sesi aktif -> lanjut ke berkas, tidak di-cache bersama', async () => {
    authenticate.mockResolvedValue({ user: {}, sessionId: 's1' });
    const { res, next } = await run({ armada_files: 'tok' });
    expect(next).toHaveBeenCalledOnce();
    expect(authenticate).toHaveBeenCalledWith('tok', 'files');
    expect(res.headers['cache-control']).toBe('private, no-cache');
  });

  it('pratinjau <iframe> diizinkan hanya dari origin frontend', async () => {
    authenticate.mockResolvedValue({ user: {}, sessionId: 's1' });
    const { res } = await run({ armada_files: 'tok' });
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBe(
      "frame-ancestors 'self' https://ams.armada.co.id",
    );
  });
});
