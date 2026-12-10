// Logika pembersihan berkas unggahan yatim (dipakai scripts/cleanup-uploads.mjs).
// Bagian murni (tanpa disk/database) diuji di uploads-cleanup.spec.ts.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Nama berkas buatan POST /files: <uuid>.<ext> (files.module.ts) */
const STORED_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]+)?$/;

/**
 * Rujukan berkas di teks database. Sengaja longgar: nama UUID di mana pun dihitung sebagai rujukan,
 * dengan atau tanpa awalan /uploads/ (mis. URL lengkap, nama saja), agar berkas yang masih
 * dipakai tidak pernah ikut terhapus.
 */
const STORED_NAME_ANYWHERE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]+)?/gi;

/**
 * Tabel yang tidak dihitung sebagai rujukan: daftar unggahan itu sendiri (berisi SEMUA nama
 * berkas) dan data teknis. Tabel lain (order, invoice, master, audit, user) semuanya dipindai.
 */
export const SKIP_TABLES = new Set([
  'file_uploads',
  'refresh_tokens',
  '_prisma_migrations',
]);

/** Tambahkan nama berkas yang dirujuk di `text` ke `into` (huruf kecil). */
export function collectRefs(text, into = new Set()) {
  for (const match of text.matchAll(STORED_NAME_ANYWHERE)) {
    const name = match[0].toLowerCase();
    into.add(name);
    // "…uuid.pdf." di akhir kalimat / tanpa ekstensi: simpan juga UUID-nya saja
    into.add(name.replace(/\..*$/, ''));
  }
  return into;
}

/** Berkas dirujuk bila nama lengkap atau UUID-nya muncul di database */
const isReferenced = (name, refs) =>
  refs.has(name.toLowerCase()) ||
  refs.has(name.toLowerCase().replace(/\..*$/, ''));

/**
 * Pilah berkas: `orphans` = nama standar, tidak dirujuk, dan lebih tua dari `minAgeDays`
 * (unggahan baru yang ordernya belum disimpan tidak ikut). Nama tidak standar tidak pernah disentuh.
 *
 * @param {{ name: string; size: number; mtimeMs: number }[]} files
 * @param {Set<string>} refs
 */
export function classify(files, refs, { now, minAgeDays }) {
  const orphans = [];
  const tooNew = [];
  const unknownNames = [];
  let referenced = 0;
  for (const file of files) {
    if (!STORED_NAME.test(file.name.toLowerCase())) {
      unknownNames.push(file);
    } else if (isReferenced(file.name, refs)) {
      referenced += 1;
    } else if (now - file.mtimeMs < minAgeDays * DAY_MS) {
      tooNew.push(file);
    } else {
      orphans.push(file);
    }
  }
  return { orphans, tooNew, unknownNames, referenced };
}

/**
 * Rem darurat: database salah / kosong membuat hampir semua berkas tampak yatim.
 * Lebih dari separuh berkas (dan minimal 20) yatim = berhenti, kecuali --force.
 */
export function looksSuspicious(orphanCount, totalCount) {
  return orphanCount >= 20 && orphanCount > totalCount / 2;
}

/** Berkas biasa di folder unggahan (tanpa subfolder & dotfile) */
export function listUploads(uploadDir) {
  if (!existsSync(uploadDir)) {
    return [];
  }
  return readdirSync(uploadDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => {
      const stat = statSync(join(uploadDir, entry.name));
      return { name: entry.name, size: stat.size, mtimeMs: stat.mtimeMs };
    });
}

/** Semua nama berkas yang dirujuk di database (semua tabel public kecuali SKIP_TABLES) */
export async function databaseRefs(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const { rows: tables } = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    const refs = new Set();
    const scanned = [];
    for (const { table_name: table } of tables) {
      if (SKIP_TABLES.has(table)) {
        continue;
      }
      const ident = `"${table.replaceAll('"', '""')}"`;
      const { rows } = await client.query(
        `SELECT row_to_json(t)::text AS line FROM ${ident} t`,
      );
      for (const { line } of rows) {
        collectRefs(line, refs);
      }
      scanned.push(table);
    }
    return { refs, scanned };
  } finally {
    await client.end();
  }
}

/** Pindahkan berkas ke folder karantina (bisa beda drive: salin lalu hapus) */
export function moveToTrash(uploadDir, trashRunDir, names) {
  mkdirSync(trashRunDir, { recursive: true });
  for (const name of names) {
    const from = join(uploadDir, name);
    const to = join(trashRunDir, name);
    try {
      renameSync(from, to);
    } catch (err) {
      if (err?.code !== 'EXDEV') {
        throw err;
      }
      copyFileSync(from, to);
      rmSync(from);
    }
  }
}

/** Hapus permanen folder karantina yang lebih tua dari `retentionDays`. Mengembalikan namanya. */
export function purgeTrash(trashDir, retentionDays, now) {
  if (!existsSync(trashDir)) {
    return [];
  }
  const removed = [];
  for (const entry of readdirSync(trashDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dir = join(trashDir, entry.name);
    if (now - statSync(dir).mtimeMs >= retentionDays * DAY_MS) {
      rmSync(dir, { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
  return removed;
}
