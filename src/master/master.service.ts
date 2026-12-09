import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hasFullAccess } from '../auth/auth.decorators.js';
import { randomUUID } from 'node:crypto';
import { changedFields } from '../audit/audit-diff.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import { validateFlexible } from '../common/validation.js';
import {
  Prisma,
  type ActiveStatus,
  type ContractRate,
  type MasterItem,
  type PnbpPortRate,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { contractsCollide, endCustomerKey } from './contract-key.js';
import {
  ContractRateCoreDto,
  MasterItemCoreDto,
  PnbpRateCoreDto,
} from './dto/master.dto.js';
import {
  isMasterResource,
  MASTER_RESOURCES,
  type MasterResource,
} from './master.constants.js';

type Json = Record<string, unknown>;

const asStatus = (value: unknown): ActiveStatus =>
  value === 'Nonaktif' ? 'Nonaktif' : 'Aktif';
const optionalString = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Nomor berikutnya dari ID berpola PREFIX-NNN (mis. RATE-007 -> RATE-008) */
const nextCode = (existing: string[], prefix: string) => {
  const max = existing.reduce((acc, code) => {
    const n = Number(code.slice(prefix.length));
    return code.startsWith(prefix) && Number.isInteger(n) && n > acc ? n : acc;
  }, 0);
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
};

@Injectable()
export class MasterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Master item generik (customer, tug-boat, barge, vessel, lokasi, pol, pod, agen, drop-point)
  // ---------------------------------------------------------------------------

  private toItem(item: MasterItem) {
    return {
      ...(item.data as Json),
      id: item.itemId,
      kode: item.kode,
      nama: item.nama,
      status: item.status,
    };
  }

  assertResource(resource: string): MasterResource {
    if (!isMasterResource(resource)) {
      throw new NotFoundException(
        `Master data "${resource}" tidak dikenal. Pilihan: ${Object.keys(MASTER_RESOURCES).join(', ')}.`,
      );
    }
    return resource;
  }

  /** Semua master sekaligus (untuk cache dropdown frontend setelah login) */
  async findAllResources() {
    const items = await this.prisma.masterItem.findMany({
      orderBy: [{ resource: 'asc' }, { position: 'asc' }],
    });
    const result = Object.fromEntries(
      Object.keys(MASTER_RESOURCES).map((key) => [key, [] as Json[]]),
    ) as Record<string, Json[]>;
    for (const item of items) {
      (result[item.resource] ??= []).push(this.toItem(item));
    }
    return result;
  }

  async findItems(resource: string) {
    const items = await this.prisma.masterItem.findMany({
      where: { resource: this.assertResource(resource) },
      orderBy: { position: 'asc' },
    });
    return items.map((i) => this.toItem(i));
  }

  async saveItem(resource: string, body: unknown, user: AuthUser) {
    const res = this.assertResource(resource);
    const payload = await validateFlexible(MasterItemCoreDto, body);
    if (hasFullAccess(user.role)) {
      return this.persistItem(res, payload, user);
    }
    // Non-admin (quick add dari form order): hanya boleh MENAMBAH item baru.
    // ID & kode dari browser diabaikan agar tidak bisa menimpa item lain; bila nama yang
    // sama (tanpa beda huruf besar/kecil) sudah ada, item itu yang dikembalikan.
    const nama = String(payload.nama).trim();
    const same = await this.prisma.masterItem.findFirst({
      where: { resource: res, nama: { equals: nama, mode: 'insensitive' } },
    });
    if (same) {
      return this.toItem(same);
    }
    const { id: _id, kode: _kode, ...fields } = payload;
    return this.persistItem(res, fields, user);
  }

  private async persistItem(
    res: MasterResource,
    payload: Record<string, unknown>,
    user: AuthUser,
  ) {
    const itemId = optionalString(payload.id) ?? randomUUID();
    const existing = await this.prisma.masterItem.findUnique({
      where: { resource_itemId: { resource: res, itemId } },
    });

    let kode = optionalString(payload.kode) ?? existing?.kode;
    if (!kode) {
      const codes = await this.prisma.masterItem.findMany({
        where: { resource: res },
        select: { kode: true },
      });
      kode = nextCode(
        codes.map((c) => c.kode),
        `${MASTER_RESOURCES[res]}-`,
      );
    }
    const nama = String(payload.nama).trim();
    // Nama unik per jenis master (tanpa beda huruf besar/kecil) agar tidak ada customer/kapal ganda
    const duplicate = await this.prisma.masterItem.findFirst({
      where: {
        resource: res,
        nama: { equals: nama, mode: 'insensitive' },
        NOT: { itemId },
      },
    });
    if (duplicate) {
      throw new ConflictException(
        `Nama "${nama}" sudah dipakai oleh data ${duplicate.kode} ("${duplicate.nama}"). Gunakan data yang sudah ada atau beri nama lain.`,
      );
    }
    const fields = {
      kode,
      nama,
      status: asStatus(payload.status ?? existing?.status),
      data: {
        ...(existing?.data as Json | undefined),
        ...payload,
        id: itemId,
        kode,
        nama,
      } as Prisma.InputJsonValue,
    };

    const saved = existing
      ? await this.prisma.masterItem.update({
          where: { id: existing.id },
          data: fields,
        })
      : await this.prisma.masterItem.create({
          data: {
            resource: res,
            itemId,
            position: await this.nextPosition('masterItem', { resource: res }),
            ...fields,
          },
        });
    await this.audit.record(
      user,
      existing ? 'master.update' : 'master.create',
      `master:${res}`,
      itemId,
      { changes: changedFields(existing?.data, fields.data) },
    );
    return this.toItem(saved);
  }

  async deleteItem(resource: string, id: string, user: AuthUser) {
    const res = this.assertResource(resource);
    const item = await this.prisma.masterItem.findUnique({
      where: { resource_itemId: { resource: res, itemId: id } },
    });
    if (!item) {
      throw new NotFoundException(
        `Data master ${res} dengan ID ${id} tidak ditemukan.`,
      );
    }
    // Data yang masih dipakai order / tarif kontrak tidak boleh hilang: referensinya
    // (PIC, NPWP, nama resmi, kapal) dipakai halaman order, invoice & laporan.
    const usage = await this.usageOf(res, item);
    if (usage.orders.length > 0 || usage.contracts.length > 0) {
      const parts = [
        usage.orders.length > 0
          ? `${usage.orders.length} order (${usage.orders.slice(0, 3).join(', ')}${usage.orders.length > 3 ? ', ...' : ''})`
          : '',
        usage.contracts.length > 0
          ? `${usage.contracts.length} tarif kontrak (${usage.contracts.slice(0, 3).join(', ')}${usage.contracts.length > 3 ? ', ...' : ''})`
          : '',
      ].filter(Boolean);
      throw new ConflictException(
        `"${item.nama}" tidak bisa dihapus karena masih dipakai ${parts.join(' dan ')}. Ubah statusnya menjadi "Nonaktif" agar tidak muncul lagi di pilihan order baru.`,
      );
    }
    await this.prisma.masterItem.delete({ where: { id: item.id } });
    await this.audit.record(user, 'master.delete', `master:${res}`, id);
    return null;
  }

  /**
   * Order (belum dihapus) & tarif kontrak yang memakai item master ini. Dicocokkan
   * lewat nama (kolom inti atau nilai string persis di JSON `data`, tanpa beda huruf
   * besar/kecil); untuk customer juga kode customer pada tarif kontrak.
   */
  private async usageOf(res: MasterResource, item: MasterItem) {
    const nama = item.nama.trim();
    const needle = `%${JSON.stringify(nama).replace(/[\\%_]/g, '\\$&')}%`;
    const orders = await this.prisma.$queryRaw<{ no: string }[]>`
      SELECT order_no AS no FROM orders
      WHERE deleted_at IS NULL
        AND (lower(customer) = lower(${nama})
          OR lower(coalesce(vessel, '')) = lower(${nama})
          OR data::text ILIKE ${needle})
      ORDER BY order_no`;
    const byCode =
      res === 'customer' && item.kode
        ? Prisma.sql`OR data->>'customerId' = ${item.kode}`
        : Prisma.empty;
    const contracts = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT rate_id AS id FROM contract_rates
      WHERE lower(customer_name) = lower(${nama})
        OR lower(coalesce(location, '')) = lower(${nama})
        OR data::text ILIKE ${needle}
        ${byCode}
      ORDER BY rate_id`;
    return {
      orders: orders.map((o) => o.no),
      contracts: contracts.map((c) => c.id),
    };
  }

  // ---------------------------------------------------------------------------
  // Tarif kontrak customer
  // ---------------------------------------------------------------------------

  private toContractRate(rate: ContractRate) {
    return {
      ...(rate.data as Json),
      id: rate.rateId,
      customerName: rate.customerName,
      service: rate.service ?? undefined,
      location: rate.location ?? undefined,
      status: rate.status,
    };
  }

  async findContractRates() {
    const rates = await this.prisma.contractRate.findMany({
      orderBy: { position: 'asc' },
    });
    return rates.map((r) => this.toContractRate(r));
  }

  async saveContractRate(body: unknown, user: AuthUser) {
    const payload = await validateFlexible(ContractRateCoreDto, body);
    let rateId = optionalString(payload.id);
    if (!rateId) {
      const ids = await this.prisma.contractRate.findMany({
        select: { rateId: true },
      });
      rateId = nextCode(
        ids.map((r) => r.rateId),
        'RATE-',
      );
    }
    const existing = await this.prisma.contractRate.findUnique({
      where: { rateId },
    });
    const fields = {
      customerName: String(payload.customerName).trim(),
      service: optionalString(payload.service),
      location: optionalString(payload.location),
      status: asStatus(payload.status ?? existing?.status),
      data: {
        ...(existing?.data as Json | undefined),
        ...payload,
        id: rateId,
      } as Prisma.InputJsonValue,
    };
    if (fields.status === 'Aktif') {
      await this.assertNoCollidingContract(rateId, fields);
    }
    const saved = existing
      ? await this.prisma.contractRate.update({
          where: { id: existing.id },
          data: fields,
        })
      : await this.prisma.contractRate.create({
          data: {
            rateId,
            position: await this.nextPosition('contractRate'),
            ...fields,
          },
        });
    await this.audit.record(
      user,
      existing ? 'contract_rate.update' : 'contract_rate.create',
      'contract_rate',
      rateId,
      { changes: changedFields(existing?.data, fields.data) },
    );
    return this.toContractRate(saved);
  }

  /**
   * Job Sales memilih tarif dari Customer + Layanan + Lokasi + End Customer. Dua kontrak aktif dengan
   * kunci yang sama membuat tarif terpilih acak, jadi kontrak kedua ditolak (contract-key.ts).
   */
  private async assertNoCollidingContract(
    rateId: string,
    fields: {
      customerName: string;
      service: string | null;
      location: string | null;
      data: Prisma.InputJsonValue;
    },
  ) {
    const others = await this.prisma.contractRate.findMany({
      where: {
        rateId: { not: rateId },
        status: 'Aktif',
        customerName: { equals: fields.customerName, mode: 'insensitive' },
      },
      orderBy: { rateId: 'asc' },
    });
    const clash = others.find((other) => contractsCollide(fields, other));
    if (!clash) {
      return;
    }
    const end = (fields.data as Json).endCustomer;
    const endLabel = endCustomerKey(end)
      ? `End Customer "${String(end).trim()}"`
      : 'tanpa End Customer (kontrak umum)';
    throw new ConflictException(
      `Sudah ada tarif kontrak aktif ${clash.rateId} untuk ${fields.customerName} • ${fields.service ?? 'LAYANAN PBM'} • ${endLabel} di lokasi yang sama. Ubah tarif ${clash.rateId} (tambahkan lokasinya di sana), pilih End Customer lain, atau nonaktifkan ${clash.rateId} terlebih dahulu.`,
    );
  }

  async deleteContractRate(id: string, user: AuthUser) {
    const deleted = await this.prisma.contractRate.deleteMany({
      where: { rateId: id },
    });
    if (deleted.count === 0) {
      throw new NotFoundException(`Tarif kontrak ${id} tidak ditemukan.`);
    }
    await this.audit.record(user, 'contract_rate.delete', 'contract_rate', id);
    return null;
  }

  // ---------------------------------------------------------------------------
  // Tarif PNBP per pelabuhan
  // ---------------------------------------------------------------------------

  private toPnbpRate(rate: PnbpPortRate) {
    return {
      ...(rate.data as Json),
      id: rate.rateId,
      portName: rate.portName,
      status: rate.status,
    };
  }

  async findPnbpRates() {
    const rates = await this.prisma.pnbpPortRate.findMany({
      orderBy: { position: 'asc' },
    });
    return rates.map((r) => this.toPnbpRate(r));
  }

  async savePnbpRate(body: unknown, user: AuthUser) {
    const payload = await validateFlexible(PnbpRateCoreDto, body);
    let rateId = optionalString(payload.id);
    if (!rateId) {
      const ids = await this.prisma.pnbpPortRate.findMany({
        select: { rateId: true },
      });
      rateId = nextCode(
        ids.map((r) => r.rateId),
        'PNBP-',
      );
    }
    const existing = await this.prisma.pnbpPortRate.findUnique({
      where: { rateId },
    });
    const fields = {
      portName: String(payload.portName).trim(),
      status: asStatus(payload.status ?? existing?.status),
      data: {
        ...(existing?.data as Json | undefined),
        ...payload,
        id: rateId,
      } as Prisma.InputJsonValue,
    };
    const saved = existing
      ? await this.prisma.pnbpPortRate.update({
          where: { id: existing.id },
          data: fields,
        })
      : await this.prisma.pnbpPortRate.create({
          data: {
            rateId,
            position: await this.nextPosition('pnbpPortRate'),
            ...fields,
          },
        });
    await this.audit.record(
      user,
      existing ? 'pnbp_rate.update' : 'pnbp_rate.create',
      'pnbp_rate',
      rateId,
      { changes: changedFields(existing?.data, fields.data) },
    );
    return this.toPnbpRate(saved);
  }

  async deletePnbpRate(id: string, user: AuthUser) {
    const deleted = await this.prisma.pnbpPortRate.deleteMany({
      where: { rateId: id },
    });
    if (deleted.count === 0) {
      throw new NotFoundException(`Tarif PNBP ${id} tidak ditemukan.`);
    }
    await this.audit.record(user, 'pnbp_rate.delete', 'pnbp_rate', id);
    return null;
  }

  /** Posisi urutan berikutnya (data baru tampil di akhir, seperti di frontend) */
  private async nextPosition(
    model: 'masterItem' | 'contractRate' | 'pnbpPortRate',
    where: { resource?: string } = {},
  ): Promise<number> {
    const agg =
      model === 'masterItem'
        ? await this.prisma.masterItem.aggregate({
            where,
            _max: { position: true },
          })
        : model === 'contractRate'
          ? await this.prisma.contractRate.aggregate({
              _max: { position: true },
            })
          : await this.prisma.pnbpPortRate.aggregate({
              _max: { position: true },
            });
    return (agg._max.position ?? -1) + 1;
  }
}
