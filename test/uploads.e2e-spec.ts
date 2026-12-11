import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { PrismaService as PrismaServiceType } from '../src/prisma/prisma.service.js';

/**
 * E2E: upload a file, then open it again through /uploads, the same way the
 * frontend does (login -> POST /files -> GET /uploads/<uuid> with the cookie).
 *
 * Needs a real PostgreSQL in DATABASE_URL with migrations applied
 * (CI: GitHub service container; locally: your dev DB from .env).
 * The test creates its own user and deletes it again afterwards.
 */

// Settings for this test only. process.env wins over .env in @nestjs/config.
const uploadTmp = mkdtempSync(join(tmpdir(), 'ams-e2e-uploads-'));
process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = uploadTmp;
process.env.COOKIE_SECURE = 'false'; // supertest talks plain http
process.env.JWT_ACCESS_SECRET ??= 'e2e-only-secret-'.padEnd(48, 'x');

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
  'latin1',
);

describe('Uploads (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaServiceType;
  const email = `e2e-${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  let userId: string;

  beforeAll(async () => {
    // Imported after the env vars above are set, so ConfigModule sees them
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/setup-app.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const nest = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(nest); // exactly the production HTTP setup (setup-app.ts)
    await nest.init();
    app = nest;

    prisma = app.get(PrismaService);
    const user = await prisma.user.create({
      data: {
        name: 'E2E Test',
        email,
        role: 'admin',
        passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (prisma && userId) {
      await prisma.fileUpload.deleteMany({ where: { uploadedById: userId } });
      await prisma.auditLog.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } }); // refresh tokens cascade
    }
    await app?.close();
    rmSync(uploadTmp, { recursive: true, force: true });
  });

  it('serves an uploaded file to a logged-in user, and refuses it without login', async () => {
    // Keeps cookies between requests, like a browser
    const browser = request.agent(app.getHttpServer());

    const login = await browser
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const token = login.body.data.token as string;
    expect(token).toBeTruthy();

    const upload = await browser
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', PDF, {
        filename: 'surat jalan.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    const url = upload.body.data.url as string;
    expect(url).toMatch(/^\/uploads\/[\w-]+\.pdf$/);

    // Logged in (armada_files cookie): the file comes back unchanged
    const file = await browser
      .get(url)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['cache-control']).toContain('private');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);

    // No cookie (e.g. incognito / link shared outside the app): refused
    await request(app.getHttpServer()).get(url).expect(401);
  });
});
