/**
 * Timeline order untuk modal Detail Order di Dashboard: riwayat kejadian order (dan invoice-nya)
 * dari audit log, diurutkan dari yang paling awal. Judul & catatan disusun di sini agar frontend
 * cukup menampilkan apa adanya.
 */

/** Satu baris audit log yang relevan untuk order */
export interface TimelineAuditRow {
  id: bigint | number | string;
  action: string;
  userId: string | null;
  userName: string | null;
  detail: unknown;
  createdAt: Date;
}

/** Data pelaku dari tabel users (role & departemen) */
export interface TimelineActor {
  role: string;
  department: string;
}

export interface OrderTimelineEntry {
  id: string;
  action: string;
  /** ISO datetime */
  at: string;
  title: string;
  note?: string;
  /** Nama pelaku saat kejadian dicatat */
  actor?: string;
  /** Divisi pelaku: departemen user, atau nama role bila departemen kosong */
  division?: string;
  /** Status order setelah kejadian ini, bila kejadian mengubah status */
  status?: string;
}

export const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  direktur: 'Direktur',
  sales: 'Sales',
  operasional: 'Operasional',
  finance: 'Finance',
  sales_ops: 'Sales & Ops',
};

const DRAFT_STATUS = 'Draft Sales';

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const formatMt = (v: number) =>
  `${v.toLocaleString('id-ID', { maximumFractionDigits: 4 })} MT`;

const formatRupiah = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : num(v);
  return n !== undefined && Number.isFinite(n)
    ? `Rp ${n.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`
    : undefined;
};

const joinNotes = (...parts: (string | undefined)[]) => {
  const filled = parts.filter((p): p is string => Boolean(p));
  return filled.length > 0 ? filled.join(' · ') : undefined;
};

const invoiceName = (d: Record<string, unknown>) =>
  text(d.invoiceNo) ? `Invoice ${text(d.invoiceNo)}` : 'Invoice';

type Described = Pick<OrderTimelineEntry, 'title' | 'note' | 'status'>;

/** Judul + catatan untuk satu aksi audit. `null` = tidak ditampilkan di timeline */
export const describeAudit = (
  action: string,
  rawDetail: unknown,
): Described | null => {
  const d =
    rawDetail && typeof rawDetail === 'object'
      ? (rawDetail as Record<string, unknown>)
      : {};
  const from = text(d.from);
  const to = text(d.to);
  const statusChanged = Boolean(to && to !== from);

  switch (action) {
    case 'order.create':
      return { title: `Order dibuat (${DRAFT_STATUS})`, status: DRAFT_STATUS };
    case 'order.update':
      return { title: 'Data order diperbarui Sales' };
    case 'order.send_to_ops':
      return { title: 'Dikirim ke Operasional', status: to };
    case 'order.operational_update':
      return statusChanged
        ? { title: `Update Ops — status menjadi ${to}`, status: to }
        : { title: 'Data operasional diperbarui' };
    case 'order.position_update': {
      const position = text(d.position);
      const fleet = Array.isArray(d.fleetPositions)
        ? d.fleetPositions.map(text).filter((p): p is string => Boolean(p))
        : [];
      const notes = text(d.notes);
      if (position) {
        return { title: `Posisi armada: ${position}`, note: notes };
      }
      if (fleet.length === 1) {
        return { title: `Posisi armada: ${fleet[0]}`, note: notes };
      }
      return {
        title: 'Posisi armada diperbarui',
        note: joinNotes(fleet.length > 0 ? fleet.join('; ') : undefined, notes),
      };
    }
    case 'order.dsr_docs_update': {
      const docs = Array.isArray(d.dsrDocs)
        ? d.dsrDocs.map(text).filter((p): p is string => Boolean(p))
        : [];
      return {
        title: 'Dokumen DSR dilengkapi',
        note: docs.length > 0 ? docs.join(', ') : undefined,
      };
    }
    case 'order.complete': {
      const finalDsr = num(d.finalDsr);
      return {
        title:
          d.revision === true
            ? 'Revisi selesai — dikirim kembali ke Finance'
            : 'Selesai Muat/Bongkar — diteruskan ke Finance',
        note:
          finalDsr !== undefined
            ? `Final DSR ${formatMt(finalDsr)}`
            : 'Final DSR belum diisi (memakai estimasi tonase)',
        status: to,
      };
    }
    case 'order.revision_request':
      return {
        title: `Dikembalikan ke ${text(d.target) ?? 'tim terkait'} untuk revisi`,
        note: text(d.opsReason)
          ? `Sales: ${text(d.reason)}\nOperasional: ${text(d.opsReason)}`
          : text(d.reason),
        status: to,
      };
    case 'order.revision_forward':
      return {
        title: 'Revisi Sales selesai — diteruskan ke Operasional',
        note: text(d.reason),
      };
    case 'order.revision_submit':
      return {
        title: 'Revisi selesai — dikirim kembali ke Finance',
        status: to,
      };
    case 'order.cancel':
      return {
        title: text(d.category)
          ? `Order dibatalkan — ${text(d.category)}`
          : 'Order dibatalkan',
        note: text(d.reason),
        status: to,
      };
    case 'invoice.create':
      return {
        title: `${invoiceName(d)} diterbitkan`,
        note: joinNotes(
          text(d.billTo) ? `Ditagihkan ke ${text(d.billTo)}` : undefined,
          formatRupiah(d.grandTotal),
        ),
      };
    case 'invoice.received':
      return { title: `${invoiceName(d)} diterima customer` };
    case 'invoice.payment':
      return {
        title: `Pembayaran ${invoiceName(d)} dikonfirmasi (Lunas)`,
        note: text(d.paymentDate)
          ? `Tanggal bayar ${text(d.paymentDate)}`
          : undefined,
      };
    case 'invoice.cancel':
      return { title: `${invoiceName(d)} dibatalkan`, note: text(d.reason) };
    default:
      return null;
  }
};

/**
 * Susun timeline order. Order lama yang dibuat sebelum audit log ada tetap punya kejadian
 * "Order dibuat" dari `createdAt`.
 */
export const buildOrderTimeline = (
  order: { createdAt: Date },
  rows: TimelineAuditRow[],
  actors: ReadonlyMap<string, TimelineActor>,
): OrderTimelineEntry[] => {
  const entries: OrderTimelineEntry[] = [];
  for (const row of rows) {
    const described = describeAudit(row.action, row.detail);
    if (!described) {
      continue;
    }
    const actor = row.userId ? actors.get(row.userId) : undefined;
    const division = actor
      ? (text(actor.department) ?? ROLE_LABELS[actor.role] ?? actor.role)
      : undefined;
    entries.push({
      id: String(row.id),
      action: row.action,
      at: row.createdAt.toISOString(),
      title: described.title,
      ...(described.note ? { note: described.note } : {}),
      ...(text(row.userName) ? { actor: text(row.userName) } : {}),
      ...(division ? { division } : {}),
      ...(described.status ? { status: described.status } : {}),
    });
  }
  if (!entries.some((e) => e.action === 'order.create')) {
    entries.unshift({
      id: 'order-created',
      action: 'order.create',
      at: order.createdAt.toISOString(),
      title: `Order dibuat (${DRAFT_STATUS})`,
      status: DRAFT_STATUS,
    });
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
};
