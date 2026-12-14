import { Get, type INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { AnalyticsController } from '../analytics/analytics.controller.js';
import { AuthController } from '../auth/auth.controller.js';
import { FilesController } from '../files/files.controller.js';
import { HealthController } from '../health/health.controller.js';
import {
  ContractRatesController,
  MasterController,
  PnbpRatesController,
} from '../master/master.controllers.js';
import { MASTER_RESOURCES } from '../master/master.constants.js';
import {
  BillingController,
  InvoicesController,
  OperationalController,
  OrdersController,
  PnbpController,
} from '../orders/orders.controllers.js';
import { UsersController } from '../users/users.controller.js';
import { createApiDocument } from './api-docs.js';
import { ApiData } from './api-response.js';

interface Schema {
  $ref?: string;
  type?: string;
  example?: unknown;
  items?: Schema;
  required?: string[];
  properties?: Record<string, Schema>;
}
type Responses = Record<
  string,
  { content?: Record<string, { schema: Schema }> }
>;

describe('dokumen API (Swagger)', () => {
  let app: INestApplication;
  let doc: OpenAPIObject;

  const responses = (method: 'get' | 'post' | 'delete', path: string) =>
    doc.paths[path]?.[method]?.responses as unknown as Responses;
  const schemaOf = (res: Responses, status: number) =>
    res[status]?.content?.['application/json']?.schema;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        AuthController,
        FilesController,
        HealthController,
        ContractRatesController,
        PnbpRatesController,
        MasterController,
        OrdersController,
        OperationalController,
        BillingController,
        InvoicesController,
        PnbpController,
        UsersController,
        AnalyticsController,
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication({ logger: false });
    doc = createApiDocument(app);
  });

  afterAll(() => app.close());

  it('semua endpoint mendokumentasikan satu response sukses berformat { success, message, data }', () => {
    const invalid = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, operation]) => {
        const res = (operation as { responses: Responses }).responses;
        const success = Object.keys(res).filter((s) => s.startsWith('2'));
        const schema = schemaOf(res, Number(success[0]));
        return success.length === 1 &&
          schema?.required?.join() === 'success,message,data'
          ? []
          : [`${method.toUpperCase()} ${path}`];
      }),
    );
    expect(invalid).toEqual([]);
  });

  it('status dan pesan mengikuti @HttpCode dan @ResponseMessage', () => {
    const created = responses('post', '/orders');
    expect(schemaOf(created, 201)?.properties?.message?.example).toBe(
      'Sales order berhasil dibuat',
    );
    const cancelled = responses('post', '/operational/orders/{id}/cancel');
    expect(cancelled[201]).toBeUndefined();
    expect(schemaOf(cancelled, 200)?.properties?.message?.example).toBe(
      'Order dibatalkan',
    );
  });

  it('membedakan data objek, daftar, dan null', () => {
    const ref = '#/components/schemas/OrderResponseDto';
    const data = (method: 'get' | 'delete', path: string) =>
      schemaOf(responses(method, path), 200)?.properties?.data;
    expect(data('get', '/orders/{id}')).toEqual({ $ref: ref });
    expect(data('get', '/orders')).toEqual({
      type: 'array',
      items: { $ref: ref },
    });
    expect(data('delete', '/orders/{id}')).toMatchObject({
      nullable: true,
      example: null,
    });
  });

  it('error memakai format seragam; 403 hanya di endpoint yang dibatasi role', () => {
    const cancel = responses('post', '/operational/orders/{id}/cancel');
    for (const status of [401, 403, 404, 409, 422]) {
      expect(schemaOf(cancel, status)).toEqual({
        $ref: '#/components/schemas/ErrorResponseDto',
      });
    }
    expect(responses('get', '/orders')[403]).toBeUndefined();
  });

  it('semua jenis master tercantum di GET /master', () => {
    const schema = doc.components?.schemas?.MasterResourcesDto as Schema;
    expect(Object.keys(schema.properties ?? {})).toEqual(
      Object.keys(MASTER_RESOURCES),
    );
  });

  it('@ApiData yang salah urutan langsung ditolak', () => {
    expect(() => {
      class WrongOrder {
        @Get()
        @ApiData(null)
        handler() {
          return null;
        }
      }
      return WrongOrder;
    }).toThrow('harus ditulis di atas @Get');
  });
});
