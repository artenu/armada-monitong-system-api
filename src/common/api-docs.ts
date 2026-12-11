import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** Dokumen OpenAPI untuk Swagger UI (/api/docs) dan /api/docs-json */
export const createApiDocument = (app: INestApplication) =>
  SwaggerModule.createDocument(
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
