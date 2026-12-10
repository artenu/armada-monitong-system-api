// Bersihkan berkas unggahan yatim: berkas di UPLOAD_DIR yang tidak dirujuk data mana pun
// (mis. diunggah lalu form dibatalkan, atau dokumen lama yang sudah diganti).
//
//   npm run uploads:cleanup               dry-run: hanya menampilkan daftar, tidak mengubah apa pun
//   npm run uploads:cleanup -- --apply    pindahkan berkas yatim ke karantina (UPLOADS_TRASH_DIR)
//
// Opsi: --min-age-days=7 (berkas lebih baru tidak disentuh), --force (lewati rem darurat).
// Karantina: <UPLOADS_TRASH_DIR>/<waktu>/; folder karantina yang lebih tua dari
// UPLOADS_TRASH_RETENTION_DAYS (default 30) dihapus permanen saat --apply berikutnya.
// Mengembalikan berkas: pindahkan kembali dari folder karantina ke UPLOAD_DIR.
import 'dotenv/config';
import { join, resolve } from 'node:path';
import { config, ROOT, stamp, urlFor } from './lib/db-backup.mjs';
import {
  classify,
  databaseRefs,
  listUploads,
  looksSuspicious,
  moveToTrash,
  purgeTrash,
} from './lib/uploads-cleanup.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const force = args.includes('--force');
const minAgeArg = args.find((a) => a.startsWith('--min-age-days='));
const minAgeDays = Number(minAgeArg?.split('=')[1] ?? 7);
const trashDir = resolve(
  ROOT,
  process.env.UPLOADS_TRASH_DIR || 'uploads-trash',
);
const trashRetentionDays = Number(
  process.env.UPLOADS_TRASH_RETENTION_DAYS || 30,
);
const time = () => new Date().toLocaleString('id-ID');
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  if (!Number.isFinite(minAgeDays) || minAgeDays < 1) {
    throw new Error('--min-age-days minimal 1');
  }
  const { dbName, uploadDir } = config();
  const files = listUploads(uploadDir);
  const { refs, scanned } = await databaseRefs(urlFor(dbName).toString());
  const now = Date.now();
  const result = classify(files, refs, { now, minAgeDays });
  const orphanBytes = result.orphans.reduce((sum, f) => sum + f.size, 0);

  console.log(
    `[${time()}] ${apply ? 'APPLY' : 'DRY-RUN'} pembersihan ${uploadDir}`,
  );
  console.log(`  Tabel dipindai: ${scanned.join(', ')}`);
  console.log(
    `  ${files.length} berkas: ${result.referenced} dipakai, ${result.orphans.length} yatim (${mb(orphanBytes)}), ` +
      `${result.tooNew.length} yatim tapi < ${minAgeDays} hari (dilewati), ` +
      `${result.unknownNames.length} nama tidak standar (dilewati)`,
  );
  for (const f of result.orphans) {
    console.log(
      `    - ${f.name}  ${mb(f.size)}  ${new Date(f.mtimeMs).toLocaleDateString('id-ID')}`,
    );
  }

  if (looksSuspicious(result.orphans.length, files.length) && !force) {
    throw new Error(
      `Rem darurat: ${result.orphans.length} dari ${files.length} berkas tampak yatim. ` +
        'Periksa DATABASE_URL & UPLOAD_DIR (database yang benar?). Bila memang benar, ulangi dengan --force.',
    );
  }
  if (!apply) {
    console.log('  Dry-run: tidak ada yang diubah. Jalankan dengan --apply.');
    return;
  }

  if (result.orphans.length > 0) {
    const runDir = join(trashDir, stamp());
    moveToTrash(
      uploadDir,
      runDir,
      result.orphans.map((f) => f.name),
    );
    console.log(
      `  ${result.orphans.length} berkas dipindah ke karantina ${runDir}`,
    );
  }
  const purged = purgeTrash(trashDir, trashRetentionDays, now);
  if (purged.length > 0) {
    console.log(
      `  ${purged.length} folder karantina > ${trashRetentionDays} hari dihapus permanen: ${purged.join(', ')}`,
    );
  }
}

main().catch((err) => {
  console.error(`[${time()}] Pembersihan gagal: ${err.message}`);
  process.exitCode = 1;
});
