import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { ResponseInterceptor } from './common/response.interceptor.js';
import { validationExceptionFactory } from './common/validation.js';
import { SessionAuthService } from './auth/session-auth.service.js';
import { uploadDir } from './files/files.module.js';
import { uploadsAccess } from './files/uploads-access.js';

/**
 * Konfigurasi HTTP global. Dipisah dari main.ts agar tes e2e memakai
 * konfigurasi yang persis sama dengan aplikasi sebenarnya.
 */
export const configureApp = (app: NestExpressApplication) => {
  const config = app.get(ConfigService);

  // Di belakang reverse proxy, req.ip harus IP user (bukan IP proxy) agar batas
  // login tidak menyatukan seluruh pengguna (lihat auth/throttle.ts)
  const trustProxy = config.get<string>('TRUST_PROXY', '').trim();
  if (trustProxy) {
    app.set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }

  app.setGlobalPrefix('api/v1');
  app.use(
    helmet({
      // API mengembalikan JSON; CSP dimatikan agar Swagger UI tetap bisa tampil
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(cookieParser());

  const origins = config
    .get<string>('CORS_ORIGINS', '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({ origin: origins, credentials: true });

  app.useBodyParser('json', { limit: '2mb' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));

  // Berkas unggahan: /uploads/* hanya untuk user yang login (cookie sesi, lihat
  // uploads-access.ts), lalu disajikan statis. URL di order tetap /uploads/<uuid>.
  app.use('/uploads', uploadsAccess(app.get(SessionAuthService), origins));
  app.useStaticAssets(uploadDir(config), {
    prefix: '/uploads/',
    index: false,
    dotfiles: 'deny',
    fallthrough: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    },
  });

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Armada Monitoring System API')
      .setDescription(
        'Backend REST API GDS / Armada Monitoring System (Standar Artenu v2.3)',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build(),
  );
  if (config.get<string>('NODE_ENV') !== 'production') {
    SwaggerModule.setup('api/docs', app, document);
  }
};
