// Ekspor data REAL (akun user + master data, TANPA order) untuk dipindahkan ke server production.
//
//   npm run db:export-server
//
// Dipakai saat order di laptop hanya data percobaan, sedangkan akun & master data sudah real.
// Database sumber (DATABASE_URL) hanya DIBACA: isinya disalin ke database sementara,
// dibersihkan di sana, lalu di-dump.
//
// Ikut dipindah:
//   users (akun & password tetap), master_items, contract_rates, pnbp_port_rates,
//   riwayat migrasi Prisma, audit_logs master/tarif/user (dipakai `db:seed` agar data yang
//   sudah dihapus lewat aplikasi tidak dibuat ulang), file_uploads + berkas yang dirujuk
//   master/tarif (mis. dokumen tarif PNBP).
// Tidak ikut:
//   orders, invoices, invoice_items, refresh_tokens (semua user login ulang),
//   log order/login, dokumen order. Nomor job di server mulai lagi dari JOB-<tahun>-001.
//
// Hasil di <BACKUP_DIR>/migrasi/:
//   armada_server_<waktu>.dump + .json   -> dipulihkan di server dengan db:restore
//   armada_server_<waktu>_uploads/       -> isinya disalin ke UPLOAD_DIR server
//   armada_server_<waktu>.sql            -> isi yang sama sebagai skrip SQL untuk Query Tool pgAdmin
//                                           (mis. dibagikan ke rekan), bisa dipakai di PostgreSQL mana pun
import 'dotenv/config';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import {
  config,
  dumpDatabase,
  dumpPortableSql,
  restoreInto,
  serverQuery,
  stamp,
  tableCounts,
  urlFor,
} from './lib/db-backup.mjs';

/** Tabel data percobaan yang dikosongkan (urutan mengikuti foreign key) */
const DROPPED_TABLES = [
  'invoice_items',
  'invoices',
  'orders',
  'refresh_tokens',
];
/** Log yang ikut: perubahan master/tarif (dipakai seed) dan pengelolaan user */
const KEPT_AUDIT_ACTIONS = [
  'master.%',
  'contract_rate.%',
  'pnbp_rate.%',
  'user.%',
];
const UPLOAD_REF = /\/uploads\/([\w.-]+)/g;

const { dbName, backupDir, uploadDir } = config();
const tmpDb = `${dbName}_export_tmp`;
const outDir = join(backupDir, 'migrasi');
const base = `armada_server_${stamp()}`;
const sourceDump = join(outDir, `${base}.source.dump`);
const dumpFile = join(outDir, `${base}.dump`);

/** Bersihkan database sementara; mengembalikan nama berkas unggahan yang masih dirujuk */
async function cleanTmpDb() {
  const client = new pg.Client({ connectionString: urlFor(tmpDb).toString() });
  await client.connect();
  try {
    await client.query('BEGIN');
    const refs = new Set();
    for (const table of ['master_items', 'contract_rates', 'pnbp_port_rates']) {
      const { rows } = await client.query(
        `SELECT data::text AS d FROM ${table}`,
      );
      for (const { d } of rows) {
        for (const m of d.matchAll(UPLOAD_REF)) refs.add(m[1]);
      }
    }
    for (const table of DROPPED_TABLES) {
      await client.query(`DELETE FROM ${table}`);
    }
    await client.query(
      `DELETE FROM audit_logs WHERE NOT (action LIKE ANY ($1::text[]))`,
      [KEPT_AUDIT_ACTIONS],
    );
    await client.query(
      `DELETE FROM file_uploads WHERE NOT (stored_name = ANY ($1::text[]))`,
      [[...refs]],
    );
    await client.query('COMMIT');
    return [...refs];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

try {
  mkdirSync(outDir, { recursive: true });
  console.log(
    `1/4 Salin ${dbName} ke database sementara ${tmpDb} (sumber hanya dibaca)...`,
  );
  dumpDatabase(dbName, sourceDump);
  await restoreInto(sourceDump, tmpDb);

  console.log('2/4 Buang order, invoice, sesi login, dan log order/login...');
  const files = await cleanTmpDb();

  console.log('3/4 Dump akun user + master data...');
  const counts = await tableCounts(tmpDb);
  dumpDatabase(tmpDb, dumpFile);
  const sqlFile = dumpFile.replace(/.dump$/, '.sql');
  dumpPortableSql(tmpDb, sqlFile);

  console.log('4/4 Salin berkas yang dirujuk master/tarif...');
  const filesDir = join(outDir, `${base}_uploads`);
  mkdirSync(filesDir, { recursive: true });
  const missing = [];
  for (const name of files) {
    const src = join(uploadDir, name);
    if (existsSync(src)) copyFileSync(src, join(filesDir, name));
    else missing.push(name);
  }
  const copied = files.length - missing.length;
  writeFileSync(
    dumpFile.replace(/\.dump$/, '.json'),
    JSON.stringify(
      {
        database: dbName,
        createdAt: new Date().toISOString(),
        label: 'server-tanpa-order',
        tables: counts,
        uploadsTotal: copied,
      },
      null,
      2,
    ),
  );

  console.log(
    `\nSelesai: ${dumpFile} (${Math.round(statSync(dumpFile).size / 1024)} KB)`,
  );
  for (const [table, n] of Object.entries(counts)) {
    console.log(`    ${table.padEnd(20)} ${n}`);
  }
  console.log(`Berkas untuk UPLOAD_DIR server: ${filesDir} (${copied} berkas)`);
  console.log(`Versi SQL untuk Query Tool pgAdmin: ${sqlFile}`);
  if (missing.length > 0) {
    console.warn(
      `PERINGATAN: ${missing.length} berkas tidak ditemukan di ${uploadDir}: ${missing.join(', ')}`,
    );
  }
  console.log(
    '\nDi server: salin file .dump + .json, salin isi folder berkas ke UPLOAD_DIR, lalu\n' +
      '  npm run db:restore -- <file>.dump --confirm <nama-database-server>\n' +
      '  npm run db:deploy\n' +
      'Tidak perlu db:seed: akun user dan master data sudah ikut.',
  );
} catch (err) {
  console.error(`EKSPOR GAGAL: ${err.message}`);
  process.exitCode = 1;
} finally {
  await serverQuery(`DROP DATABASE IF EXISTS "${tmpDb}" WITH (FORCE)`).catch(
    () => {},
  );
  if (existsSync(sourceDump)) unlinkSync(sourceDump);
}
