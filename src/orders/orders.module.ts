import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { BillingService } from './billing.service.js';
import { InvoicesService } from './invoices.service.js';
import { OperationalService } from './operational.service.js';
import {
  BillingController,
  InvoicesController,
  OperationalController,
  OrdersController,
  PnbpController,
} from './orders.controllers.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';
import { PnbpService } from './pnbp.service.js';

/** Satu fitur = siklus hidup order (Sales -> Operasional -> Finance) */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [
    OrdersController,
    OperationalController,
    BillingController,
    InvoicesController,
    PnbpController,
  ],
  providers: [
    OrdersRepository,
    OrdersService,
    OperationalService,
    BillingService,
    InvoicesService,
    PnbpService,
  ],
})
export class OrdersModule {}
