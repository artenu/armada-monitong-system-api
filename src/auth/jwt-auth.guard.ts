import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from './auth.decorators.js';
import type { AuthenticatedRequest } from './auth-user.js';
import { SessionAuthService } from './session-auth.service.js';

export { SESSION_ENDED_MESSAGE } from './session-auth.service.js';

/**
 * Guard global: semua endpoint wajib login kecuali yang ditandai @Public().
 * Token, sesi, dan status user dicek di setiap request (lihat SessionAuthService).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessionAuth: SessionAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context
      .switchToHttp()
      .getRequest<Request & Partial<AuthenticatedRequest>>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

    const { user, sessionId } = await this.sessionAuth.authenticate(
      token,
      'access',
    );
    req.user = user;
    req.sessionId = sessionId;
    return true;
  }
}
