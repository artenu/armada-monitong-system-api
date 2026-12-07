// Smoke test end-to-end terhadap server yang sedang berjalan. Membuat order & user uji.
// JANGAN dijalankan ke server/database yang dipakai user. Pakai: npm run smoke
// (scripts/smoke-db.mjs menyiapkan database armada_test + server test di port 8001).
// Manual: SMOKE_BASE_URL=<url>/api/v1 node scripts/smoke-test.mjs <pw-admin> <pw-sales> <pw-ops> <pw-salesops> <pw-accounting> [pw-direktur]
import { readFileSync } from 'node:fs';

const BASE = process.env.SMOKE_BASE_URL;
if (!BASE) {
  console.error(
    'SMOKE_BASE_URL wajib diisi. Gunakan "npm run smoke" agar memakai database test terpisah.',
  );
  process.exit(1);
}
const ORIGIN = new URL(BASE).origin;
const [adminPw, salesPw, opsPw, salesOpsPw, accPw, direkturPw] =
  process.argv.slice(2);
let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  OK   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

async function call(method, path, { token, body, cookie, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return {
    status: res.status,
    json,
    setCookie: res.headers.get('set-cookie'),
    setCookies: res.headers.getSetCookie(),
  };
}

/** Cookie akses berkas /uploads (armada_files) dari respons login/refresh */
const filesCookieOf = (r) =>
  (r.setCookies ?? [])
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('armada_files=')) ?? '';

async function login(email, password) {
  let r = await call('POST', '/auth/login', { body: { email, password } });
  if (r.status === 429) {
    // Batas login (throttler) tercapai: tunggu jendela 1 menit berikutnya
    console.log('  ...  batas login tercapai, menunggu 61 detik');
    await new Promise((done) => setTimeout(done, 61_000));
    r = await call('POST', '/auth/login', { body: { email, password } });
  }
  const cookie = r.setCookie ? r.setCookie.split(';')[0] : '';
  return {
    ...r,
    token: r.json?.data?.token,
    cookie,
    filesCookie: filesCookieOf(r),
  };
}

console.log('\n[Health & Auth]');
const health = await call('GET', '/health');
check('GET /health 200', health.status === 200 && health.json.success === true);
const wrong = await login('sales@armada.local', 'salah-password');
check(
  'login password salah -> 401 + pesan',
  wrong.status === 401 && wrong.json.message === 'Email atau password salah.',
  JSON.stringify(wrong.json),
);
const unknown = await login('tidakada@armada.local', 'apapun123');
check(
  'login email tak terdaftar -> 401 pesan sama',
  unknown.status === 401 &&
    unknown.json.message === 'Email atau password salah.',
);
const badBody = await call('POST', '/auth/login', {
  body: { email: 'bukan-email' },
});
check(
  'login body salah -> 422 + errors',
  badBody.status === 422 && Array.isArray(badBody.json.errors),
  JSON.stringify(badBody.json),
);

const admin = await login('admin@armada.local', adminPw);
const sales = await login('sales@armada.local', salesPw);
const ops = await login('ops@armada.local', opsPw);
const salesOps = await login('salesops@armada.local', salesOpsPw);
const acc = await login('accounting@armada.local', accPw);
check(
  'login 5 akun berhasil',
  [admin, sales, ops, salesOps, acc].every((s) => s.status === 200 && s.token),
);
check(
  'login mengembalikan user.role',
  sales.json.data.user.role === 'sales' &&
    salesOps.json.data.user.role === 'sales_ops' &&
    acc.json.data.user.role === 'finance',
);
check(
  'refresh token di cookie httpOnly',
  /HttpOnly/i.test(sales.setCookie ?? '') &&
    /Path=\/api\/v1\/auth/i.test(sales.setCookie ?? ''),
  sales.setCookie,
);
check('refresh token TIDAK ada di body', !('refreshToken' in sales.json.data));
let bruteStatus = 0;
for (let i = 0; i < 11; i++) {
  bruteStatus = (
    await call('POST', '/auth/login', {
      body: { email: 'Tebak.Password@armada.local ', password: 'salah-' + i },
    })
  ).status;
}
check('11x salah password ke 1 email -> 429', bruteStatus === 429);
const otherAccount = await call('POST', '/auth/login', {
  body: { email: 'admin@armada.local', password: adminPw },
});
check(
  'akun lain dari IP yang sama tetap bisa login (batas per IP + email)',
  otherAccount.status === 200,
  String(otherAccount.status),
);
let refreshLimited = false;
for (let i = 0; i < 40; i++) {
  if ((await call('POST', '/auth/refresh')).status === 429)
    refreshLimited = true;
}
check('40x refresh beruntun tidak kena 429 (batas 300/menit)', !refreshLimited);
const noAuth = await call('GET', '/orders');
check(
  'tanpa token -> 401',
  noAuth.status === 401 && noAuth.json.success === false,
);
const me = await call('GET', '/auth/me', { token: salesOps.token });
check(
  'GET /auth/me',
  me.status === 200 && me.json.data.email === 'salesops@armada.local',
);

console.log('\n[Sales]');
const orderBody = {
  id: 'JOB-LOKAL-999',
  status: 'Lunas', // harus diabaikan server
  customer: 'PT ADP',
  service: 'LAYANAN PBM',
  vessel: 'MV LARUS',
  pol: 'Muara Berau',
  pod: 'PLTU Paiton',
  dropPoint: 'Muara Berau â†’ PLTU Paiton',
  startDate: '2026-11-25',
  estimatedTonnage: 7500,
  chargeUnit: '/MT',
  rateType: 'Contract',
  fieldBaruDariFrontend: { contoh: true },
};
const created = await call('POST', '/orders', {
  token: sales.token,
  body: orderBody,
});
const orderId = created.json?.data?.id;
check(
  'sales buat order -> 201',
  created.status === 201,
  JSON.stringify(created.json),
);
check(
  'nomor JOB dibuat server',
  /^JOB-\d{4}-\d{3}$/.test(orderId ?? ''),
  orderId,
);
check(
  'status dipaksa Draft Sales',
  created.json?.data?.status === 'Draft Sales',
);
check(
  'field baru frontend tetap tersimpan',
  created.json?.data?.fieldBaruDariFrontend?.contoh === true,
);
const invalid = await call('POST', '/orders', {
  token: sales.token,
  body: { service: 'LAYANAN PBM', estimatedTonnage: 'banyak' },
});
check(
  'order tanpa customer -> 422 + errors per field',
  invalid.status === 422 &&
    invalid.json.errors.some((e) => e.field === 'customer') &&
    invalid.json.errors.some((e) => e.field === 'estimatedTonnage'),
  JSON.stringify(invalid.json),
);
const accCreate = await call('POST', '/orders', {
  token: acc.token,
  body: orderBody,
});
check('accounting tidak bisa buat order -> 403', accCreate.status === 403);
const soCreate = await call('POST', '/orders', {
  token: salesOps.token,
  body: { ...orderBody, customer: 'PT CEP' },
});
check('sales_ops bisa buat order (akses Sales)', soCreate.status === 201);
const edit = await call('PUT', `/orders/${orderId}`, {
  token: sales.token,
  body: { notes: 'catatan revisi' },
});
check(
  'edit draft',
  edit.status === 200 &&
    edit.json.data.notes === 'catatan revisi' &&
    edit.json.data.customer === 'PT ADP',
);
const opsEdit = await call('PUT', `/orders/${orderId}`, {
  token: ops.token,
  body: { notes: 'x' },
});
check('operasional tidak bisa edit order sales -> 403', opsEdit.status === 403);
const sent = await call('POST', `/orders/${orderId}/send-to-ops`, {
  token: sales.token,
});
check(
  'kirim ke Ops -> Operational',
  sent.status === 200 && sent.json.data.status === 'Operational',
);
const editAfter = await call('PUT', `/orders/${orderId}`, {
  token: sales.token,
  body: { notes: 'y' },
});
check(
  'edit setelah dikirim -> 409',
  editAfter.status === 409,
  JSON.stringify(editAfter.json),
);
const del = await call('DELETE', `/orders/${orderId}`, { token: sales.token });
check('hapus setelah dikirim -> 409', del.status === 409);
const allOrders = await call('GET', '/orders', { token: acc.token });
check(
  'semua role bisa baca /orders (dashboard)',
  allOrders.status === 200 && allOrders.json.data.length >= 2,
);

console.log('\n[Operasional]');
const opsList = await call('GET', '/operational/orders', { token: ops.token });
check(
  'ops melihat order Operational, bukan Draft',
  opsList.json.data.some((o) => o.id === orderId) &&
    opsList.json.data.every((o) => o.status !== 'Draft Sales'),
);
const salesOpsList = await call('GET', '/operational/orders', {
  token: salesOps.token,
});
check('sales_ops bisa akses Operasional', salesOpsList.status === 200);
const salesOpsDenied = await call('GET', '/operational/orders', {
  token: sales.token,
});
check(
  'sales biasa tidak bisa akses Operasional -> 403',
  salesOpsDenied.status === 403,
);
const opsUpdate = await call('PUT', `/operational/orders/${orderId}`, {
  token: ops.token,
  body: { agentPhone: '0812', mooringPic: 'Pak Budi' },
});
check(
  'update ops -> Proses Muat + field baru tersimpan',
  opsUpdate.json?.data?.status === 'Proses Muat' &&
    opsUpdate.json.data.mooringPic === 'Pak Budi',
  JSON.stringify(opsUpdate.json),
);
const triggerIncomplete = await call('PUT', `/operational/orders/${orderId}`, {
  token: salesOps.token,
  body: {
    status: 'Siap Ditagihkan',
    sofDocName: 'sof.pdf',
    sofDocUrl: '/uploads/x.pdf',
  },
});
check(
  'PBM belum lengkap dokumen -> Siap Ditagihkan ditolak 409 + daftar dokumen',
  triggerIncomplete.status === 409 &&
    /Stowage Plan/.test(triggerIncomplete.json.message) &&
    /No Damage Report/.test(triggerIncomplete.json.message) &&
    !/Statement of Fact/.test(triggerIncomplete.json.message),
  JSON.stringify(triggerIncomplete.json),
);
const trigger = await call('PUT', `/operational/orders/${orderId}`, {
  token: salesOps.token,
  body: {
    status: 'Siap Ditagihkan',
    sofDocName: 'sof.pdf',
    sofDocUrl: '/uploads/x.pdf',
    staleweightDocUrl: '/uploads/x.pdf',
    finalDsrDocUrl: '/uploads/x.pdf',
    noDamageDocUrl: '/uploads/x.pdf',
  },
});
check(
  'trigger dokumen -> Siap Ditagihkan',
  trigger.json?.data?.status === 'Siap Ditagihkan',
);
const illegal = await call('PUT', `/operational/orders/${orderId}`, {
  token: ops.token,
  body: { status: 'Lunas' },
});
check(
  'ops tidak bisa set Lunas / mundurkan status finance',
  illegal.json?.data?.status === 'Siap Ditagihkan',
);
const posBilling = await call(
  'PUT',
  `/operational/orders/${orderId}/position`,
  {
    token: ops.token,
    body: { position: 'Muara Berau' },
  },
);
check(
  'update lokasi order tahap penagihan -> 409',
  posBilling.status === 409,
  JSON.stringify(posBilling.json),
);
const complete = await call('POST', `/operational/orders/${orderId}/complete`, {
  token: ops.token,
  body: { completeDate: '2026-11-26', finalDsr: 7450.5 },
});
check(
  'complete -> finalDsr & vesselCompleteDate',
  complete.status === 200 &&
    complete.json.data.finalDsr === 7450.5 &&
    complete.json.data.vesselCompleteDate === '2026-11-26',
);
const completeBad = await call(
  'POST',
  `/operational/orders/${orderId}/complete`,
  { token: ops.token, body: { completeDate: 'besok', finalDsr: -1 } },
);
check('complete payload salah -> 422', completeBad.status === 422);

console.log('\n[Finance / Accounting]');
const billList = await call('GET', '/billing/orders', { token: acc.token });
check(
  'accounting melihat order siap ditagih',
  billList.json.data.some((o) => o.id === orderId),
);
const opsBilling = await call('GET', '/billing/orders', { token: ops.token });
check('ops tidak bisa akses billing -> 403', opsBilling.status === 403);
const recvEarly = await call('PATCH', `/billing/orders/${orderId}/received`, {
  token: acc.token,
  body: {},
});
check('diterima sebelum invoice -> 409', recvEarly.status === 409);

// PNBP otomatis dari Master Data Tarif PNBP (keputusan PO 3 Des 2026).
// Order PBM Domestik, POD PLTU Paiton (tidak ada tarif) -> POL Muara Berau, Final DSR 7.450,5 MT:
// 7.450,5 x 700 = 5.215.350; x 58,94 = 439.132; x 62,31 = 464.241 -> 6.118.723
const PNBP_ORDER = 6118723;
const pnbpOrder = await call('GET', `/billing/orders/${orderId}/pnbp`, {
  token: acc.token,
});
check(
  'PNBP order dari Master PNBP (POD tanpa tarif -> POL Muara Berau)',
  pnbpOrder.json?.data?.total === PNBP_ORDER &&
    pnbpOrder.json.data.portName === 'Muara Berau' &&
    pnbpOrder.json.data.lines.length === 3 &&
    pnbpOrder.json.data.lines[0].amount === 5215350 &&
    pnbpOrder.json.data.billedIn === null,
  JSON.stringify(pnbpOrder.json),
);
const quoteRkbm = await call('POST', '/billing/pnbp/quote', {
  token: sales.token,
  body: {
    service: 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR',
    activityType: 'Ekspor',
    tonnage: 10000,
    pol: 'Jetty BET',
    pod: 'Muara Jawa',
  },
});
check(
  'estimasi PNBP RKBM (sales): barang 50% saja',
  quoteRkbm.status === 200 &&
    quoteRkbm.json.data.lines.length === 1 &&
    quoteRkbm.json.data.lines[0].ratePerTon === 700 &&
    quoteRkbm.json.data.total === 7000000,
  JSON.stringify(quoteRkbm.json),
);
const quoteFree = await call('POST', '/billing/pnbp/quote', {
  token: sales.token,
  body: {
    service: 'LAYANAN PBM',
    tonnage: 5000,
    pol: 'Jetty CEP',
    pod: 'Muara Berau',
    endUser: 'PT CEP',
  },
});
const quoteCustoms = await call('POST', '/billing/pnbp/quote', {
  token: acc.token,
  body: {
    service: 'JASA PENGAWASAN KEPABEANAN & COO',
    tonnage: 5000,
    pod: 'Muara Berau',
  },
});
check(
  'jetty milik End User gratis; Kepabeanan tanpa PNBP',
  quoteFree.json?.data?.free === true &&
    quoteFree.json.data.total === 0 &&
    quoteCustoms.json?.data?.applicable === false &&
    quoteCustoms.json.data.total === 0,
  JSON.stringify([quoteFree.json, quoteCustoms.json]),
);
const quoteOps = await call('POST', '/billing/pnbp/quote', {
  token: ops.token,
  body: { service: 'LAYANAN PBM' },
});
const quoteBad = await call('POST', '/billing/pnbp/quote', {
  token: sales.token,
  body: { service: '', tonnage: -5 },
});
check(
  'estimasi PNBP: ops -> 403, payload salah -> 422',
  quoteOps.status === 403 && quoteBad.status === 422,
  JSON.stringify([quoteOps.status, quoteBad.status]),
);
const invoice = await call('POST', `/billing/orders/${orderId}/invoice`, {
  token: acc.token,
  body: {
    invoiceNo: 'INV/2026/11/001',
    invoiceDate: '2026-11-27',
    invoiceDocUrl: '/uploads/inv.pdf',
    dueDate: '2026-12-27',
    ratePerTon: 11000,
    subtotalJasa: 761139750,
    includePph23: true,
    ppnAmount: 83725373, // hitungan browser (Math.round); server membulatkan ke bawah
    totalPnbpReimbursement: 1000000,
    totalInvoice: 830642328,
  },
});
check(
  'invoice (form lama) -> Terkirim + sentDate',
  invoice.json?.data?.status === 'Terkirim' &&
    /^\d{4}-\d{2}-\d{2}$/.test(invoice.json.data.sentDate),
  JSON.stringify(invoice.json),
);
check(
  'PPN, PPh 23, PNBP & total dihitung server (PNBP browser 1.000.000 diabaikan)',
  invoice.json?.data?.ppnAmount === 83725372 &&
    invoice.json.data.pph23Amount === 15222795 &&
    invoice.json.data.totalInvoice === 829642327 + PNBP_ORDER &&
    invoice.json.data.totalPnbpReimbursement === PNBP_ORDER &&
    invoice.json.data.pnbpBarangAmount === 5215350 &&
    invoice.json.data.invoices?.length === 1,
  JSON.stringify({
    ppn: invoice.json?.data?.ppnAmount,
    pph: invoice.json?.data?.pph23Amount,
    total: invoice.json?.data?.totalInvoice,
  }),
);
const pnbpTwice = await call('POST', `/billing/orders/${orderId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: 'INV/2026/11/001-B',
    invoiceDate: '2026-11-27',
    invoiceDocUrl: '/uploads/inv.pdf',
    subtotal: 1000,
    includePnbp: true,
  },
});
const pnbpAfter = await call('GET', `/billing/orders/${orderId}/pnbp`, {
  token: acc.token,
});
check(
  'PNBP ditagih dua kali di order yang sama -> 409; billedIn terisi',
  pnbpTwice.status === 409 &&
    pnbpTwice.json.errors?.[0]?.field === 'includePnbp' &&
    pnbpAfter.json?.data?.billedIn?.invoiceNo === 'INV/2026/11/001',
  JSON.stringify([pnbpTwice.json, pnbpAfter.json?.data?.billedIn]),
);
const recv = await call('PATCH', `/billing/orders/${orderId}/received`, {
  token: acc.token,
  body: { receivedDate: '2026-11-28' },
});
check(
  'diterima -> Diterima',
  recv.json?.data?.status === 'Diterima' &&
    recv.json.data.receivedDate === '2026-11-28',
);
const pay = await call('POST', `/billing/orders/${orderId}/payment`, {
  token: acc.token,
  body: { paymentDate: '2026-12-10', paymentNotes: 'Transfer BCA' },
});
check(
  'pembayaran -> Lunas',
  pay.json?.data?.status === 'Lunas' &&
    pay.json.data.paymentNotes === 'Transfer BCA',
);
const final = await call('GET', `/orders/${orderId}`, { token: sales.token });
check(
  'data order lengkap dari sales sampai lunas',
  final.json.data.invoiceNo === 'INV/2026/11/001' &&
    final.json.data.sofDocName === 'sof.pdf' &&
    final.json.data.fieldBaruDariFrontend?.contoh === true,
);

console.log('\n[Invoice multi-pihak]');
// Satu kapal ditagih ke 2 pihak: bongkar muat ke PTB, fender ke ZADIN
const mo = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT CEP',
    service: 'LAYANAN PBM',
    vessel: 'MV. EVER SUCCESS',
  },
});
const moId = mo.json.data.id;
await call('POST', `/orders/${moId}/send-to-ops`, { token: sales.token });
const moNoDocs = await call('POST', `/operational/orders/${moId}/complete`, {
  token: ops.token,
  body: { completeDate: '2026-11-28', finalDsr: 56500 },
});
const moAfterReject = await call('GET', `/orders/${moId}`, {
  token: ops.token,
});
check(
  'Selesai Muat PBM tanpa dokumen wajib -> 409, status tetap Operational',
  moNoDocs.status === 409 &&
    /dokumen wajib/i.test(moNoDocs.json.message) &&
    moAfterReject.json.data.status === 'Operational' &&
    moAfterReject.json.data.finalDsr === undefined,
  JSON.stringify(moNoDocs.json),
);
await call('PUT', `/operational/orders/${moId}`, {
  token: ops.token,
  body: {
    sofDocUrl: '/uploads/x.pdf',
    staleweightDocUrl: '/uploads/x.pdf',
    finalDsrDocUrl: '/uploads/x.pdf',
    noDamageDocUrl: '/uploads/x.pdf',
  },
});
const moDone = await call('POST', `/operational/orders/${moId}/complete`, {
  token: ops.token,
  body: { completeDate: '2026-11-28', finalDsr: 56500 },
});
check(
  'Selesai Muat PBM setelah 4 dokumen lengkap -> Siap Ditagihkan',
  moDone.json?.data?.status === 'Siap Ditagihkan',
  JSON.stringify(moDone.json),
);
const invPtb = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: '040/29062026/PTB/GSB',
    invoiceDate: '2026-11-28',
    invoiceDocUrl: '/uploads/inv.pdf',
    dueDate: '2026-12-28',
    billTo: 'PT BUP PTB',
    includePph23: true,
    noDebitNote: 'DN-UJI',
    items: [
      {
        itemCode: '1001',
        description: 'Jasa Bongkar Muat MV Ever Success',
        qty: 56500,
        unit: 'MT',
        unitPrice: 13471.5,
      },
    ],
  },
});
check(
  'invoice ke PTB: total sama dengan invoice asli (829.642.327)',
  invPtb.status === 201 &&
    invPtb.json.data.totalJasa === 829642327 &&
    invPtb.json.data.items.length === 1 &&
    invPtb.json.data.noDebitNote === 'DN-UJI',
  JSON.stringify(invPtb.json),
);
const moAfterInv = await call('GET', `/orders/${moId}`, { token: acc.token });
check(
  'dokumen invoice tampil di order (link tabel Billing + per invoice)',
  moAfterInv.json?.data?.invoiceDocUrl === '/uploads/inv.pdf' &&
    moAfterInv.json.data.invoiceDocName === 'inv.pdf' &&
    moAfterInv.json.data.invoices?.[0]?.invoiceDocUrl === '/uploads/inv.pdf',
  JSON.stringify(moAfterInv.json?.data),
);
const dupNo = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: ' 040/29062026/ptb/gsb ',
    invoiceDate: '2026-11-28',
    invoiceDocUrl: '/uploads/inv.pdf',
    subtotal: 1000,
  },
});
check(
  'nomor invoice dobel (beda huruf/spasi) -> 409 + errors.invoiceNo',
  dupNo.status === 409 && dupNo.json.errors?.[0]?.field === 'invoiceNo',
  JSON.stringify(dupNo.json),
);
const chk = await call(
  'GET',
  `/billing/invoices/check-number?invoiceNo=${encodeURIComponent('040/29062026/PTB/GSB')}`,
  { token: acc.token },
);
check('cek nomor invoice: sudah dipakai', chk.json?.data?.available === false);
const noAmount = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: 'TANPA-NOMINAL',
    invoiceDate: '2026-11-28',
    invoiceDocUrl: '/uploads/inv.pdf',
  },
});
check('invoice tanpa item/subtotal -> 422', noAmount.status === 422);
const splitMismatch = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: 'SPLIT-SALAH',
    invoiceDate: '2026-11-28',
    invoiceDocUrl: '/uploads/inv.pdf',
    subtotal: 12000000,
    items: [{ description: 'Jasa Kepabeanan', qty: 2, unitPrice: 12000000 }],
  },
});
check(
  'items nominal penuh + subtotal dibagi -> 422 errors.subtotal',
  splitMismatch.status === 422 &&
    splitMismatch.json.errors?.[0]?.field === 'subtotal' &&
    /Rp 24\.000\.000/.test(splitMismatch.json.errors[0].message),
  JSON.stringify(splitMismatch.json),
);
const noDoc = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: 'TANPA-DOKUMEN',
    invoiceDate: '2026-11-28',
    subtotal: 1000,
  },
});
check(
  'invoice tanpa dokumen PDF -> 422 errors.invoiceDocUrl',
  noDoc.status === 422 && noDoc.json.errors?.[0]?.field === 'invoiceDocUrl',
  JSON.stringify(noDoc.json),
);
const invZma = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: '025/29062026/ZMA/GSB',
    invoiceDate: '2026-11-28',
    invoiceDocUrl: '/uploads/inv.pdf',
    billTo: 'PT ZADIN',
    includePph23: true,
    items: [
      {
        itemCode: '1003',
        description: 'Jasa Fender',
        qty: 56500,
        unit: 'MT',
        unitPrice: 500,
      },
    ],
  },
});
check(
  'invoice ke ZADIN: total 30.792.500',
  invZma.json?.data?.totalJasa === 30792500,
);
let moOrder = (await call('GET', `/orders/${moId}`, { token: acc.token })).json
  .data;
check(
  'order punya 2 invoice, status Terkirim, total gabungan',
  moOrder.status === 'Terkirim' &&
    moOrder.invoices?.length === 2 &&
    moOrder.totalInvoice === 829642327 + 30792500,
  JSON.stringify({
    s: moOrder.status,
    n: moOrder.invoices?.length,
    t: moOrder.totalInvoice,
  }),
);
await call('POST', `/billing/invoices/${invPtb.json.data.id}/payment`, {
  token: acc.token,
  body: { paymentDate: '2026-12-01' },
});
moOrder = (await call('GET', `/orders/${moId}`, { token: acc.token })).json
  .data;
check(
  '1 dari 2 invoice lunas -> order tetap Terkirim',
  moOrder.status === 'Terkirim',
);
const cancelZma = await call(
  'POST',
  `/billing/invoices/${invZma.json.data.id}/cancel`,
  {
    token: acc.token,
    body: { reason: 'Salah nomor' },
  },
);
moOrder = (await call('GET', `/orders/${moId}`, { token: acc.token })).json
  .data;
check(
  'invoice ZADIN dibatalkan -> sisa 1 invoice lunas -> order Lunas',
  cancelZma.json?.data?.status === 'Batal' && moOrder.status === 'Lunas',
  JSON.stringify({ c: cancelZma.json?.data?.status, s: moOrder.status }),
);
const reuseNo = await call('POST', `/billing/orders/${moId}/invoices`, {
  token: acc.token,
  body: {
    invoiceNo: '025/29062026/ZMA/GSB',
    invoiceDate: '2026-11-28',
    invoiceDocUrl: '/uploads/inv.pdf',
    billTo: 'PT ZADIN',
    subtotal: 28250000,
    includePph23: true,
  },
});
check(
  'nomor dari invoice batal bisa dipakai lagi',
  reuseNo.status === 201,
  JSON.stringify(reuseNo.json),
);
const salesInv = await call('GET', '/billing/invoices', { token: sales.token });
check('sales tidak bisa akses invoice -> 403', salesInv.status === 403);
const invList = await call('GET', `/billing/invoices?orderNo=${moId}`, {
  token: acc.token,
});
check(
  'daftar invoice per order (termasuk yang batal)',
  invList.json?.data?.length === 3,
);

console.log('\n[Refresh token]');
const refreshed = await call('POST', '/auth/refresh', { cookie: sales.cookie });
const newCookie = refreshed.setCookie ? refreshed.setCookie.split(';')[0] : '';
check(
  'refresh dengan cookie -> token baru',
  refreshed.status === 200 &&
    refreshed.json.data.token &&
    newCookie &&
    newCookie !== sales.cookie,
);
const reuse = await call('POST', '/auth/refresh', { cookie: sales.cookie });
check('refresh token lama dipakai ulang -> 401', reuse.status === 401);
const afterTheft = await call('POST', '/auth/refresh', { cookie: newCookie });
check(
  'setelah dipakai ulang, seluruh family dicabut -> 401',
  afterTheft.status === 401,
);
const theftAccess = await call('GET', '/auth/me', { token: sales.token });
check(
  'access token sesi yang dicuri ikut tidak berlaku -> 401',
  theftAccess.status === 401,
);
// Sesi sales dicabut oleh deteksi pencurian di atas: login ulang untuk tes berikutnya
Object.assign(sales, await login('sales@armada.local', salesPw));
const noCookie = await call('POST', '/auth/refresh');
check('refresh tanpa cookie -> 401', noCookie.status === 401);

console.log('\n[Master data]');
const all = await call('GET', '/master', { token: ops.token });
const expected = JSON.parse(
  readFileSync(new URL('../prisma/seed-data.json', import.meta.url), 'utf8'),
);
const counts = (obj) =>
  Object.fromEntries(
    Object.entries(obj ?? {})
      .map(([k, v]) => [k, v.length])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
check(
  'GET /master semua resource sesuai seed-data.json',
  JSON.stringify(counts(all.json.data)) ===
    JSON.stringify(counts(expected.masterData)),
  JSON.stringify(counts(all.json.data)),
);
const rates = await call('GET', '/master/contract-rates', {
  token: sales.token,
});
check(
  `tarif kontrak ${expected.contractRates.length}`,
  rates.json.data?.length === expected.contractRates.length,
  `${rates.status} ${JSON.stringify(rates.json).slice(0, 200)}`,
);
const pnbp = await call('GET', '/master/pnbp-rates', { token: acc.token });
check(
  `tarif PNBP ${expected.pnbpPortRates.length}`,
  pnbp.json.data?.length === expected.pnbpPortRates.length,
);
const badRes = await call('GET', '/master/tidak-ada', { token: sales.token });
check('resource tak dikenal -> 404', badRes.status === 404);
const newItem = await call('POST', '/master/vessel', {
  token: admin.token,
  body: {
    id: 'tes-1',
    nama: 'MV UJI COBA',
    status: 'Aktif',
    subDetail: 'Panamax',
  },
});
check(
  'admin tambah vessel (kode otomatis MV-xxx)',
  newItem.status === 200 &&
    /^MV-\d{3}$/.test(newItem.json.data.kode) &&
    newItem.json.data.subDetail === 'Panamax',
  JSON.stringify(newItem.json),
);
const salesMaster = await call('POST', '/master/vessel', {
  token: sales.token,
  body: { id: 'tes-1', nama: 'MV UJI COBA', subDetail: 'DIUBAH SALES' },
});
const tes1 = (
  await call('GET', '/master/vessel', { token: sales.token })
).json.data.find((v) => v.id === 'tes-1');
check(
  'non-admin tidak bisa mengubah master yang sudah ada',
  salesMaster.status === 200 && tes1?.subDetail === 'Panamax',
  JSON.stringify(tes1),
);
const dupName = await call('POST', '/master/vessel', {
  token: admin.token,
  body: { id: 'tes-2', nama: '  mv uji coba ', status: 'Aktif' },
});
check(
  'nama master ganda (beda huruf/spasi) -> 409',
  dupName.status === 409 && /sudah dipakai/.test(dupName.json.message),
  JSON.stringify(dupName.json),
);
const sameName = await call('POST', '/master/vessel', {
  token: admin.token,
  body: { id: 'tes-1', nama: 'MV UJI COBA', subDetail: 'Panamax Edit' },
});
check(
  'edit master dengan namanya sendiri tetap boleh',
  sameName.status === 200 && sameName.json.data.subDetail === 'Panamax Edit',
  JSON.stringify(sameName.json),
);
const delItem = await call('DELETE', '/master/vessel/tes-1', {
  token: admin.token,
});
check('admin hapus vessel', delItem.status === 200);
const customers = (
  await call('GET', '/master/customer', { token: admin.token })
).json.data;
const cep = customers.find((c) => c.nama === 'PT CEP');
const delCep = await call('DELETE', `/master/customer/${cep?.id}`, {
  token: admin.token,
});
const cepStill = (
  await call('GET', '/master/customer', { token: admin.token })
).json.data.some((c) => c.id === cep?.id);
check(
  'hapus customer yang dipakai order & kontrak -> 409, data tetap ada',
  delCep.status === 409 &&
    /order/.test(delCep.json.message) &&
    /tarif kontrak/.test(delCep.json.message) &&
    /Nonaktif/.test(delCep.json.message) &&
    cepStill,
  JSON.stringify(delCep.json),
);
const vessels = (await call('GET', '/master/vessel', { token: admin.token }))
  .json.data;
const everSuccess = vessels.find((v) => v.nama === 'MV. EVER SUCCESS');
const delVessel = await call('DELETE', `/master/vessel/${everSuccess?.id}`, {
  token: admin.token,
});
check(
  'hapus vessel yang dipakai order -> 409',
  delVessel.status === 409 && /\d+ order \(JOB-/.test(delVessel.json.message),
  JSON.stringify(delVessel.json),
);
const newPnbp = await call('POST', '/master/pnbp-rates', {
  token: admin.token,
  body: { portName: 'Balikpapan', barangEksporPerTon: 1400, status: 'Aktif' },
});
check(
  'tambah tarif PNBP (ID otomatis)',
  newPnbp.status === 200 && String(newPnbp.json.data.id).startsWith('PNBP-'),
  JSON.stringify(newPnbp.json),
);
await call('DELETE', `/master/pnbp-rates/${newPnbp.json.data.id}`, {
  token: admin.token,
});

console.log('\n[Sinkron FE 28-30 Nov]');
const usdRate = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: {
    customerName: 'PT UJI USD',
    customerId: 'USD',
    service: 'LAYANAN PBM',
    location: 'Semua Lokasi',
    currency: 'USD',
    usdExchangeRate: 16300,
    pbmRatePerTon: 0.75,
    pbmEksporUsdPerTon: 0.75,
    locationRates: [
      {
        id: 'LOC-1',
        location: 'Muara Berau',
        currency: 'USD',
        pbmRatePerTon: 0.8,
      },
    ],
  },
});
check(
  'tarif kontrak USD + kurs + locationRates tersimpan',
  usdRate.status === 200 &&
    usdRate.json.data.currency === 'USD' &&
    usdRate.json.data.usdExchangeRate === 16300 &&
    usdRate.json.data.locationRates?.[0]?.pbmRatePerTon === 0.8,
  JSON.stringify(usdRate.json),
);

console.log('\n[Kontrak per End Customer]');
const rkbm = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';
const ecBody = (endCustomer, extra = {}) => ({
  customerName: 'PT UJI EC',
  customerId: 'UJIEC',
  service: rkbm,
  location: 'Jetty CEP',
  endCustomer,
  rkbmMuatPerTon: 250,
  ...extra,
});
const ecA = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: ecBody('PT KS'),
});
const ecB = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: ecBody('PT MP'),
});
check(
  'satu customer, 2 kontrak RKBM lokasi sama dengan End Customer berbeda -> boleh',
  ecA.status === 200 && ecB.status === 200,
  JSON.stringify([ecA.json, ecB.json]),
);
const ecDup = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: ecBody(' pt ks ', { location: 'Semua Lokasi' }),
});
check(
  'kontrak aktif kedua dengan Customer+Layanan+End Customer sama & lokasi bertumpuk -> 409',
  ecDup.status === 409 &&
    String(ecDup.json.message).includes(ecA.json.data?.id),
  JSON.stringify(ecDup.json),
);
const ecInactive = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: ecBody('PT KS', { status: 'Nonaktif' }),
});
check(
  'kontrak duplikat berstatus Nonaktif boleh disimpan',
  ecInactive.status === 200,
  JSON.stringify(ecInactive.json),
);
const ecEdit = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: ecBody('PT KS', { id: ecA.json.data?.id, rkbmMuatPerTon: 260 }),
});
check(
  'mengubah kontrak itu sendiri tidak dianggap bertabrakan',
  ecEdit.status === 200,
  JSON.stringify(ecEdit.json),
);
for (const r of [ecA, ecB, ecInactive]) {
  if (r.json.data?.id) {
    await call('DELETE', `/master/contract-rates/${r.json.data.id}`, {
      token: admin.token,
    });
  }
}

await call('DELETE', `/master/contract-rates/${usdRate.json.data.id}`, {
  token: admin.token,
});
const badCurrency = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: { customerName: 'PT UJI', currency: 'usd' },
});
check('mata uang selain IDR/USD -> 422', badCurrency.status === 422);
const badLocCurrency = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: {
    customerName: 'PT UJI',
    locationRates: [{ location: 'Muara Jawa', currency: 'EUR' }],
  },
});
check(
  'mata uang di locationRates divalidasi -> 422',
  badLocCurrency.status === 422 &&
    JSON.stringify(badLocCurrency.json.errors).includes('currency'),
  JSON.stringify(badLocCurrency.json),
);
const badKurs = await call('POST', '/master/contract-rates', {
  token: admin.token,
  body: { customerName: 'PT UJI', currency: 'USD', usdExchangeRate: 0 },
});
check('kurs USD 0 -> 422', badKurs.status === 422);
const pbmOrder = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT CEP',
    endUser: 'PT CEP',
    service: 'LAYANAN PBM',
    pol: 'Jetty CEP',
    pod: 'Jetty CEP',
    kegiatanLokasi: 'Jetty CEP',
    dropPoint: 'Jetty CEP',
    polJettyType: 'Private',
  },
});
check(
  'order PBM dengan POL = POD = lokasi kegiatan diterima',
  pbmOrder.status === 201 &&
    pbmOrder.json.data.pod === 'Jetty CEP' &&
    pbmOrder.json.data.polJettyType === 'Private',
);
const fmOrder = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT ZADIN',
    service: 'LAYANAN JASA FENDER & MOORING',
    bargeNomination: '-',
  },
});
check(
  'order Fender & Mooring tanpa tug boat, barge "-" diterima',
  fmOrder.status === 201 &&
    fmOrder.json.data.bargeNomination === '-' &&
    fmOrder.json.data.tugBoat === undefined,
);
const rkbmMb = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT ADP',
    service: 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR',
    rkbmType: 'Muat / Bongkar',
  },
});
await call('POST', `/orders/${rkbmMb.json.data.id}/send-to-ops`, {
  token: sales.token,
});
await call('PUT', `/operational/orders/${rkbmMb.json.data.id}`, {
  token: ops.token,
  body: { rkbmDocName: 'sk-rkbm.pdf', rkbmDocUrl: '/uploads/x.pdf' },
});
const rkbmMbDone = await call(
  'POST',
  `/operational/orders/${rkbmMb.json.data.id}/complete`,
  {
    token: ops.token,
    body: { completeDate: '2026-11-30', finalDsr: 7500, isBongkar: false },
  },
);
check(
  'rkbmType "Muat / Bongkar" diterima sampai Siap Ditagihkan',
  rkbmMb.status === 201 &&
    rkbmMbDone.json?.data?.rkbmType === 'Muat / Bongkar' &&
    rkbmMbDone.json.data.status === 'Siap Ditagihkan' &&
    rkbmMbDone.json.data.loadingEndDate === '2026-11-30',
  JSON.stringify(rkbmMbDone.json),
);
// Rincian armada per baris (fleetPairs) & RKBM tanpa vessel dengan POD jetty
const fleetPairs = [
  {
    tugBoat: 'TB. HARMONY XIX',
    barge: 'BG. LINTAS SAMUDERA 139',
    tonnage: 7600,
  },
  {
    tugBoat: 'TB. HARMONY III',
    barge: 'BG. LINTAS SAMUDERA 150',
    tonnage: 7600,
  },
];
// JSONB tidak menjaga urutan key objek: bandingkan isi per baris
const samePairs = (a) =>
  Array.isArray(a) &&
  a.length === fleetPairs.length &&
  a.every(
    (p, i) =>
      p.tugBoat === fleetPairs[i].tugBoat &&
      p.barge === fleetPairs[i].barge &&
      p.tonnage === fleetPairs[i].tonnage,
  );
const fpOrder = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT ADP',
    endUser: 'PT ADP',
    service: 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR',
    pol: 'Muara Berau',
    pod: 'Jetty ADP (Kutai Lama)',
    polJettyType: 'Private',
    tugBoat: 'TB. HARMONY XIX, TB. HARMONY III',
    bargeNomination: 'BG. LINTAS SAMUDERA 139, BG. LINTAS SAMUDERA 150',
    estimatedTonnage: 15200,
    fleetPairs,
  },
});
check(
  'RKBM tanpa vessel, POD jetty, fleetPairs per baris tersimpan',
  fpOrder.status === 201 &&
    fpOrder.json.data.vessel === undefined &&
    samePairs(fpOrder.json.data.fleetPairs),
  JSON.stringify(fpOrder.json),
);
const fpId = fpOrder.json.data.id;
await call('POST', `/orders/${fpId}/send-to-ops`, { token: sales.token });
const fpOps = await call('PUT', `/operational/orders/${fpId}`, {
  token: ops.token,
  body: { rkbmDocName: 'sk-rkbm.pdf', rkbmDocUrl: '/uploads/sk-rkbm.pdf' },
});
check(
  'update operasional tidak menimpa fleetPairs',
  fpOps.status === 200 && samePairs(fpOps.json.data.fleetPairs),
);

console.log('\n[Final DSR & posisi per pasangan armada (RKBM)]');
const pairRows = (extra) =>
  fleetPairs.map((p, i) => ({
    barge: p.barge,
    tugBoat: p.tugBoat,
    ...extra(i),
  }));
const fpForged = await call('PUT', `/operational/orders/${fpId}`, {
  token: ops.token,
  body: { fleetPairs: [{ barge: 'BG PALSU', tugBoat: 'TB PALSU' }] },
});
check(
  'Operasional tidak bisa mengganti daftar armada milik Sales',
  fpForged.status === 200 && samePairs(fpForged.json.data.fleetPairs),
);
const fpPos = await call('PUT', `/operational/orders/${fpId}/position`, {
  token: ops.token,
  body: {
    fleetPositions: pairRows((i) => ({
      position: i === 0 ? 'Muara Berau Anchorage' : '',
      positionUpdatedAt: '2026-12-01T08:00',
    })),
  },
});
const fpPairs = fpPos.json?.data?.fleetPairs ?? [];
check(
  'posisi per pasangan tersimpan + riwayat; baris kosong tidak diubah',
  fpPos.status === 200 &&
    fpPairs[0]?.position === 'Muara Berau Anchorage' &&
    fpPairs[0]?.positionHistory?.length === 1 &&
    fpPairs[0].positionHistory[0].updatedBy !== undefined &&
    fpPairs[1]?.position === undefined &&
    fpPos.json.data.fleetPositions === undefined &&
    fpPairs[1]?.tonnage === 7600,
  JSON.stringify(fpPos.json),
);
const fpPosStale = await call('PUT', `/operational/orders/${fpId}/position`, {
  token: ops.token,
  body: {
    fleetPositions: [
      {
        barge: fleetPairs[0].barge,
        tugBoat: fleetPairs[0].tugBoat,
        position: 'X',
      },
    ],
  },
});
check(
  'posisi per armada dari layar usang (jumlah beda) -> 409',
  fpPosStale.status === 409,
);
const fpViaOps = await call('PUT', `/operational/orders/${fpId}`, {
  token: ops.token,
  body: {
    fleetPositions: pairRows(() => ({ position: 'Jetty ADP' })),
  },
});
check(
  'Update Ops tidak bisa mengubah posisi per armada -> 422',
  fpViaOps.status === 422,
  JSON.stringify(fpViaOps.json),
);
const fpAll = await call('PUT', `/operational/orders/${fpId}/position`, {
  token: ops.token,
  body: {
    position: 'Jetty ADP',
    positionUpdatedAt: '2026-12-01T12:00',
    notes: 'Sandar',
  },
});
const fpAllPairs = fpAll.json?.data?.fleetPairs ?? [];
check(
  'posisi order tanpa rincian -> diterapkan ke semua pasangan + riwayat',
  fpAll.status === 200 &&
    fpAll.json.data.position === 'Jetty ADP' &&
    fpAll.json.data.status === fpPos.json.data.status &&
    fpAllPairs.length === fleetPairs.length &&
    fpAllPairs.every((p) => p.position === 'Jetty ADP') &&
    fpAllPairs[0].positionHistory?.length === 2 &&
    fpAllPairs[0].positionHistory[1].notes === 'Sandar',
  JSON.stringify(fpAll.json),
);
const fpWrong = await call('POST', `/operational/orders/${fpId}/complete`, {
  token: ops.token,
  body: {
    completeDate: '2026-12-02',
    fleetPairs: pairRows(() => ({ finalDsr: 7000 })).map((r, i) =>
      i === 1 ? { ...r, barge: 'BG. LAIN' } : r,
    ),
  },
});
const fpNegative = await call('POST', `/operational/orders/${fpId}/complete`, {
  token: ops.token,
  body: {
    completeDate: '2026-12-02',
    fleetPairs: pairRows((i) => ({ finalDsr: i === 0 ? -1 : 7000 })),
  },
});
const fpNoDsr = await call('POST', `/operational/orders/${fpId}/complete`, {
  token: ops.token,
  body: { completeDate: '2026-12-02' },
});
const fpStill = await call('GET', `/orders/${fpId}`, { token: ops.token });
check(
  'Final DSR per armada: tongkang beda -> 409, negatif -> 422, tanpa DSR -> 422, status tetap',
  fpWrong.status === 409 &&
    fpNegative.status === 422 &&
    fpNegative.json?.errors?.some((e) => e.field.startsWith('fleetPairs')) &&
    fpNoDsr.status === 422 &&
    fpStill.json.data.status === 'Proses Muat',
  JSON.stringify([fpWrong.json, fpNegative.json, fpNoDsr.json]),
);
const fpBadDoc = await call('POST', `/operational/orders/${fpId}/complete`, {
  token: ops.token,
  body: {
    completeDate: '2026-12-02',
    fleetPairs: pairRows((i) => ({
      finalDsr: 7000,
      ...(i === 0 ? { finalDsrDocUrl: 'https://contoh.com/dsr.pdf' } : {}),
    })),
  },
});
check(
  'dokumen DSR per armada bukan berkas unggahan -> 422',
  fpBadDoc.status === 422 &&
    JSON.stringify(fpBadDoc.json.errors).includes('finalDsrDocUrl'),
  JSON.stringify(fpBadDoc.json),
);
const dsrDoc = '/uploads/3f2b9c1e-6d1a-4c55-9e0b-2a7d8f1c0b11.pdf';
const fpDone = await call('POST', `/operational/orders/${fpId}/complete`, {
  token: ops.token,
  body: {
    completeDate: '2026-12-02',
    finalDsr: 1, // diabaikan: total dihitung server dari rincian
    fleetPairs: pairRows((i) => ({
      finalDsr: [7300.83, 7300.39][i],
      // Dokumen DSR opsional: pasangan kedua belum punya dokumen
      ...(i === 0
        ? { finalDsrDocUrl: dsrDoc, finalDsrDocName: 'DSR BG 139.pdf' }
        : {}),
    })),
  },
});
const donePairs = fpDone.json?.data?.fleetPairs ?? [];
check(
  'selesai muat sekaligus: Final DSR per armada + total dihitung server',
  fpDone.status === 200 &&
    fpDone.json.data.status === 'Siap Ditagihkan' &&
    fpDone.json.data.finalDsr === 14601.22 &&
    donePairs[0]?.finalDsr === 7300.83 &&
    donePairs[1]?.finalDsr === 7300.39 &&
    donePairs[0]?.position === 'Jetty ADP' &&
    donePairs[0]?.finalDsrDocUrl === dsrDoc &&
    donePairs[0]?.finalDsrDocName === 'DSR BG 139.pdf' &&
    donePairs[1]?.finalDsrDocUrl === undefined &&
    donePairs[1]?.tonnage === 7600,
  JSON.stringify(fpDone.json),
);
const dsrDoc2 = '/uploads/9a8b7c6d-1111-4222-8333-444455556666.pdf';
const fpDocs = await call('PUT', `/operational/orders/${fpId}/dsr-docs`, {
  token: ops.token,
  body: {
    fleetPairs: pairRows((i) => ({
      finalDsr: 1, // diabaikan: angka DSR terkunci
      ...(i === 1
        ? { finalDsrDocUrl: dsrDoc2, finalDsrDocName: 'DSR BG 150.pdf' }
        : {}),
    })),
  },
});
const docPairs = fpDocs.json?.data?.fleetPairs ?? [];
check(
  'lengkapi dokumen DSR setelah selesai: dokumen bertambah, angka & status tetap',
  fpDocs.status === 200 &&
    docPairs[0]?.finalDsrDocUrl === dsrDoc &&
    docPairs[1]?.finalDsrDocUrl === dsrDoc2 &&
    docPairs[1]?.finalDsr === 7300.39 &&
    fpDocs.json.data.finalDsr === 14601.22 &&
    fpDocs.json.data.status === 'Siap Ditagihkan',
  JSON.stringify(fpDocs.json),
);
const fpDocsSales = await call('PUT', `/operational/orders/${fpId}/dsr-docs`, {
  token: sales.token,
  body: { fleetPairs: pairRows(() => ({})) },
});
check(
  'sales tidak bisa melengkapi dokumen DSR -> 403',
  fpDocsSales.status === 403,
);

console.log('\n[Quick add master dari form order]');
const qa = await call('POST', '/master/vessel', {
  token: sales.token,
  body: {
    id: '1',
    kode: 'MV-001',
    nama: 'MV. QUICK ADD UJI',
    subDetail: 'Bulk Carrier',
  },
});
check(
  'sales bisa tambah vessel baru (ID & kode dari server, bukan dari browser)',
  qa.status === 200 &&
    qa.json.data.id !== '1' &&
    qa.json.data.kode !== 'MV-001' &&
    qa.json.data.nama === 'MV. QUICK ADD UJI',
  JSON.stringify(qa.json),
);
const firstVessel = all.json.data.vessel[0];
const afterQa = await call('GET', `/master/vessel`, { token: sales.token });
check(
  'quick add tidak menimpa item lain dengan ID sama',
  afterQa.json.data.find((v) => v.id === firstVessel.id)?.nama ===
    firstVessel.nama,
);
const qaDup = await call('POST', '/master/vessel', {
  token: ops.token,
  body: { nama: 'mv. quick add uji' },
});
check(
  'nama yang sudah ada dipakai ulang, tidak dobel',
  qaDup.status === 200 &&
    qaDup.json.data.id === qa.json.data.id &&
    afterQa.json.data.filter(
      (v) => v.nama.toLowerCase() === 'mv. quick add uji',
    ).length === 1,
);
const qaFinance = await call('POST', '/master/vessel', {
  token: acc.token,
  body: { nama: 'MV. FINANCE UJI' },
});
check('finance tidak bisa tambah master -> 403', qaFinance.status === 403);
const qaDelete = await call('DELETE', `/master/vessel/${qa.json.data.id}`, {
  token: sales.token,
});
check('sales tidak bisa hapus master -> 403', qaDelete.status === 403);
await call('DELETE', `/master/vessel/${qa.json.data.id}`, {
  token: admin.token,
});

console.log('\n[Log lokasi armada]');
const trk = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT ADP',
    service: 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR',
  },
});
const trkId = trk.json.data.id;
await call('POST', `/orders/${trkId}/send-to-ops`, { token: sales.token });
const pos1 = await call('PUT', `/operational/orders/${trkId}/position`, {
  token: ops.token,
  body: { position: 'Jetty ADP', positionUpdatedAt: '2026-11-27T08:00' },
});
const pos2 = await call('PUT', `/operational/orders/${trkId}/position`, {
  token: ops.token,
  body: {
    position: 'Muara Berau',
    positionUpdatedAt: '2026-11-27T14:30',
    notes: 'Sandar',
    positionHistory: [{ position: 'PALSU', timestamp: 'x' }],
  },
});
const hist = pos2.json?.data?.positionHistory ?? [];
check(
  'log lokasi disusun server: 2 entri, kiriman browser diabaikan',
  pos1.status === 200 &&
    pos2.status === 200 &&
    hist.length === 2 &&
    hist[0].position === 'Jetty ADP' &&
    hist[1].position === 'Muara Berau' &&
    !hist.some((h) => h.position === 'PALSU'),
  JSON.stringify(hist),
);
check(
  'updatedBy diambil dari user yang login',
  hist.every((h) => h.updatedBy === ops.json.data.user.name),
);
const pos3 = await call('PUT', `/operational/orders/${trkId}`, {
  token: ops.token,
  body: { finalDsr: 7500 },
});
check(
  'update tanpa posisi tidak mengubah log',
  pos3.json?.data?.positionHistory?.length === 2,
);
const opsSame = await call('PUT', `/operational/orders/${trkId}`, {
  token: ops.token,
  body: { position: 'Muara Berau', mooringPic: 'Pak Andi' },
});
check(
  'Update Ops dengan posisi sama (form lama) tetap tersimpan, log tidak berubah',
  opsSame.status === 200 &&
    opsSame.json.data.mooringPic === 'Pak Andi' &&
    opsSame.json.data.positionHistory?.length === 2,
  JSON.stringify(opsSame.json),
);
const opsMove = await call('PUT', `/operational/orders/${trkId}`, {
  token: ops.token,
  body: { position: 'Jetty ADP' },
});
check(
  'Update Ops dengan posisi berbeda -> 422 (lokasi lewat Dashboard / Tracking)',
  opsMove.status === 422 &&
    JSON.stringify(opsMove.json).includes('Tracking Lokasi'),
  JSON.stringify(opsMove.json),
);
const posEmpty = await call('PUT', `/operational/orders/${trkId}/position`, {
  token: ops.token,
  body: { position: '  ' },
});
check('update lokasi tanpa posisi -> 422', posEmpty.status === 422);
const posSales = await call('PUT', `/operational/orders/${trkId}/position`, {
  token: sales.token,
  body: { position: 'Jetty ADP' },
});
check('sales tidak bisa update lokasi -> 403', posSales.status === 403);
const docsNotDone = await call('PUT', `/operational/orders/${trkId}/dsr-docs`, {
  token: ops.token,
  body: { fleetPairs: [{ barge: 'BG A', tugBoat: 'TB A' }] },
});
check(
  'lengkapi dokumen DSR sebelum Selesai Muat -> 409',
  docsNotDone.status === 409,
  JSON.stringify(docsNotDone.json),
);
const legacy = await call('POST', '/orders', {
  token: sales.token,
  body: {
    customer: 'PT ADP',
    service: 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR',
    bargeNomination: 'BG LAMA 1, BG LAMA 2',
    tugBoat: 'TB LAMA 1, TB LAMA 2',
  },
});
const legacyId = legacy.json.data.id;
await call('POST', `/orders/${legacyId}/send-to-ops`, { token: sales.token });
const legacyPos = await call(
  'PUT',
  `/operational/orders/${legacyId}/position`,
  {
    token: ops.token,
    body: {
      fleetPositions: [
        { barge: 'BG LAMA 1', tugBoat: 'TB LAMA 1', position: 'Muara Jawa' },
        { barge: 'BG LAMA 2', tugBoat: 'TB LAMA 2', position: '' },
      ],
    },
  },
);
check(
  'order lama tanpa fleetPairs: posisi per pasangan dari teks tongkang/tug boat',
  legacyPos.status === 200 &&
    legacyPos.json.data.fleetPairs?.length === 2 &&
    legacyPos.json.data.fleetPairs[0].position === 'Muara Jawa' &&
    legacyPos.json.data.fleetPairs[1].position === undefined,
  JSON.stringify(legacyPos.json),
);
const posAdmin = await call('PUT', `/operational/orders/${trkId}/position`, {
  token: admin.token,
  body: { position: 'Jetty ADP', positionUpdatedAt: '2026-11-28T09:00' },
});
check(
  'admin bisa update lokasi; status order tidak berubah',
  posAdmin.status === 200 &&
    posAdmin.json.data.positionHistory?.length === 3 &&
    posAdmin.json.data.status === opsSame.json.data.status,
  JSON.stringify(posAdmin.json),
);

console.log('\n[Users]');
const users = await call('GET', '/users', { token: admin.token });
check(
  'admin list users (tanpa password hash)',
  users.status === 200 &&
    users.json.data.length >= 5 &&
    !JSON.stringify(users.json).includes('passwordHash'),
);
const salesUsers = await call('GET', '/users', { token: sales.token });
check('non-admin -> 403', salesUsers.status === 403);
const shortPw = await call('POST', '/users', {
  token: admin.token,
  body: {
    name: 'Uji',
    email: 'uji@armada.local',
    role: 'sales',
    password: '123',
  },
});
check(
  'password pendek -> 422',
  shortPw.status === 422 &&
    shortPw.json.errors.some((e) => e.field === 'password'),
);
const dup = await call('POST', '/users', {
  token: admin.token,
  body: {
    name: 'Dup',
    email: 'SALES@armada.local',
    role: 'sales',
    password: 'rahasia123',
  },
});
check('email duplikat -> 409', dup.status === 409, JSON.stringify(dup.json));
const selfDisable = await call(
  'PATCH',
  `/users/${admin.json.data.user.id}/status`,
  { token: admin.token },
);
check(
  'admin tidak bisa nonaktifkan diri sendiri -> 409',
  selfDisable.status === 409,
);

console.log('\n[Upload]');
const pdf = new Blob(['%PDF-1.4\n%uji\n'], { type: 'application/pdf' });
const form = new FormData();
form.append('file', pdf, 'Surat Penunjukan.pdf');
const up = await call('POST', '/files', { token: sales.token, form });
check(
  'upload PDF -> url /uploads/...',
  up.status === 201 && /^\/uploads\/[0-9a-f-]+\.pdf$/.test(up.json.data.url),
  JSON.stringify(up.json),
);
const fileUrl = ORIGIN + up.json.data.url;
check(
  'login -> cookie berkas httpOnly khusus path /uploads',
  /^armada_files=.+; Max-Age=\d+; Path=\/uploads; .*HttpOnly.*SameSite=Lax/i.test(
    ops.setCookies.find((c) => c.startsWith('armada_files=')) ?? '',
  ),
  JSON.stringify(ops.setCookies),
);
const fileNoLogin = await fetch(fileUrl);
check(
  'berkas /uploads tanpa login -> 401',
  fileNoLogin.status === 401 &&
    fileNoLogin.headers.get('cache-control') === 'no-store',
);
const fileWithAccess = await fetch(fileUrl, {
  headers: { Authorization: `Bearer ${ops.token}` },
});
check(
  'access token API tidak berlaku untuk /uploads -> 401',
  fileWithAccess.status === 401,
);
const fileRes = await fetch(fileUrl, { headers: { Cookie: ops.filesCookie } });
check(
  'berkas bisa diunduh di /uploads dengan cookie sesi (user lain)',
  fileRes.status === 200 &&
    fileRes.headers.get('content-type')?.includes('pdf') &&
    fileRes.headers.get('cache-control') === 'private, no-cache' &&
    !fileRes.headers.get('x-frame-options') &&
    /frame-ancestors 'self'/.test(
      fileRes.headers.get('content-security-policy') ?? '',
    ),
  JSON.stringify(Object.fromEntries(fileRes.headers)),
);
const fileAsBearer = await call('GET', '/auth/me', {
  token: ops.filesCookie.slice('armada_files='.length),
});
check(
  'token cookie berkas tidak berlaku untuk API -> 401',
  fileAsBearer.status === 401,
);
const exe = new FormData();
exe.append(
  'file',
  new Blob(['MZ'], { type: 'application/x-msdownload' }),
  'virus.exe',
);
const upBad = await call('POST', '/files', { token: sales.token, form: exe });
check(
  'upload .exe ditolak -> 422',
  upBad.status === 422,
  JSON.stringify(upBad.json),
);
const upNoAuth = await call('POST', '/files', { form });
check('upload tanpa login -> 401', upNoAuth.status === 401);

if (direkturPw) {
  console.log('\n[Direktur - akses penuh]');
  const dir = await login('direktur@armada.local', direkturPw);
  check(
    'login direktur',
    dir.status === 200 && dir.json.data.user.role === 'direktur',
  );
  const pages = await Promise.all([
    call('GET', '/users', { token: dir.token }),
    call('GET', '/billing/orders', { token: dir.token }),
    call('GET', '/operational/orders', { token: dir.token }),
    call('GET', '/master', { token: dir.token }),
  ]);
  check(
    'direktur bisa buka Users, Billing, Operasional, Master',
    pages.every((p) => p.status === 200),
    pages.map((p) => p.status).join(','),
  );
  const dirOrder = await call('POST', '/orders', {
    token: dir.token,
    body: { customer: 'PT ADP', service: 'LAYANAN PBM' },
  });
  check('direktur bisa membuat order', dirOrder.status === 201);
  const dirMaster = await call('POST', '/master/agen', {
    token: dir.token,
    body: { id: 'tes-dir', nama: 'AGEN UJI DIREKTUR' },
  });
  check('direktur bisa ubah master data', dirMaster.status === 200);
  await call('DELETE', '/master/agen/tes-dir', { token: dir.token });
  const dirId = dir.json.data.user.id;
  const ownName = await call('PUT', `/users/${dirId}`, {
    token: dir.token,
    body: { name: 'Direktur', role: 'direktur', status: 'Aktif' },
  });
  check('direktur bisa edit profil sendiri', ownName.status === 200);
  const ownRole = await call('PUT', `/users/${dirId}`, {
    token: dir.token,
    body: { role: 'sales' },
  });
  check('direktur tidak bisa ubah role sendiri -> 409', ownRole.status === 409);
}

console.log('\n[Sesi]');
const tmpEmail = 'sesi-uji@armada.local';
const tmpPw = 'SesiUji-12345';
const tmpUser = await call('POST', '/users', {
  token: admin.token,
  body: { name: 'Uji Sesi', email: tmpEmail, role: 'admin', password: tmpPw },
});
check(
  'buat akun uji sesi',
  tmpUser.status === 201,
  JSON.stringify(tmpUser.json),
);
const tmpId = tmpUser.json?.data?.id;
const devA = await login(tmpEmail, tmpPw);
const devB = await login(tmpEmail, tmpPw);
const changeOwn = await call('PUT', `/users/${tmpId}`, {
  token: devA.token,
  body: { password: tmpPw + 'x' },
});
check('ganti password sendiri', changeOwn.status === 200);
const meA = await call('GET', '/auth/me', { token: devA.token });
check('sesi yang mengganti password tetap aktif', meA.status === 200);
const meB = await call('GET', '/auth/me', { token: devB.token });
check(
  'sesi perangkat lain langsung berakhir (access token) -> 401',
  meB.status === 401 &&
    meB.json.message === 'Sesi berakhir. Silakan login kembali.',
);
const refB = await call('POST', '/auth/refresh', { cookie: devB.cookie });
check('sesi perangkat lain tidak bisa refresh -> 401', refB.status === 401);
const byAdmin = await call('PUT', `/users/${tmpId}`, {
  token: admin.token,
  body: { password: tmpPw },
});
check('admin reset password user lain', byAdmin.status === 200);
const meA2 = await call('GET', '/auth/me', { token: devA.token });
check(
  'password direset admin -> semua sesi user berakhir',
  meA2.status === 401,
);
const devC = await login(tmpEmail, tmpPw);
const devD = await login(tmpEmail, tmpPw);
const logoutAll = await call('POST', '/auth/logout-all', { token: devC.token });
check('logout semua perangkat', logoutAll.status === 200);
const [meC, meD, refD] = await Promise.all([
  call('GET', '/auth/me', { token: devC.token }),
  call('GET', '/auth/me', { token: devD.token }),
  call('POST', '/auth/refresh', { cookie: devD.cookie }),
]);
check(
  'setelah logout semua: semua token & refresh -> 401',
  meC.status === 401 && meD.status === 401 && refD.status === 401,
);
const devE = await login(tmpEmail, tmpPw);
await call('PATCH', `/users/${tmpId}/status`, { token: admin.token });
const meE = await call('GET', '/auth/me', { token: devE.token });
check('akun dinonaktifkan -> token langsung 401', meE.status === 401);
const delTmp = await call('DELETE', `/users/${tmpId}`, { token: admin.token });
check('hapus akun uji sesi', delTmp.status === 200);
const forged = await call('GET', '/auth/me', {
  token: admin.token.slice(0, -2) + (admin.token.endsWith('AA') ? 'BB' : 'AA'),
});
check('token dimodifikasi -> 401', forged.status === 401);

console.log('\n[Logout]');
const out = await call('POST', '/auth/logout', { cookie: ops.cookie });
check('logout', out.status === 200);
const afterLogout = await call('POST', '/auth/refresh', { cookie: ops.cookie });
check('refresh setelah logout -> 401', afterLogout.status === 401);
const tokenAfterLogout = await call('GET', '/auth/me', { token: ops.token });
check(
  'access token langsung tidak berlaku setelah logout -> 401',
  tokenAfterLogout.status === 401,
);
check(
  'logout menghapus cookie berkas',
  out.setCookies.some((c) => /^armada_files=;.*Path=\/uploads/.test(c)),
  JSON.stringify(out.setCookies),
);
const fileAfterLogout = await fetch(fileUrl, {
  headers: { Cookie: ops.filesCookie },
});
check(
  'cookie berkas lama langsung tidak berlaku setelah logout -> 401',
  fileAfterLogout.status === 401,
);

console.log(`\nHasil: ${pass} lolos, ${fail} gagal`);
process.exit(fail ? 1 : 0);
