import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { loginAccountTracker } from './throttle.js';

const ctx = {} as ExecutionContext;

describe('loginAccountTracker', () => {
  it('melacak per IP + email (tanpa beda huruf besar/kecil & spasi)', async () => {
    const a = await loginAccountTracker(
      { ip: '10.0.0.1', body: { email: ' Sales@Armada.local ' } },
      ctx,
    );
    const b = await loginAccountTracker(
      { ip: '10.0.0.1', body: { email: 'sales@armada.local' } },
      ctx,
    );
    expect(a).toBe('10.0.0.1|sales@armada.local');
    expect(a).toBe(b);
  });

  it('akun berbeda dari IP yang sama punya jatah sendiri', async () => {
    const a = await loginAccountTracker(
      { ip: '10.0.0.1', body: { email: 'sales@armada.local' } },
      ctx,
    );
    const b = await loginAccountTracker(
      { ip: '10.0.0.1', body: { email: 'ops@armada.local' } },
      ctx,
    );
    expect(a).not.toBe(b);
  });

  it('body tanpa email tetap aman', async () => {
    expect(await loginAccountTracker({ ip: '10.0.0.1' }, ctx)).toBe(
      '10.0.0.1|',
    );
  });
});
