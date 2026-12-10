import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  classify,
  collectRefs,
  listUploads,
  looksSuspicious,
  moveToTrash,
  purgeTrash,
} from './uploads-cleanup.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 10);
const A = '3f2b9c1e-6d1a-4c55-9e0b-2a7d8f1c0b11';
const B = '28c26571-2bf1-4487-a242-567f496b0165';
const C = 'a9622a75-2335-43ec-bba1-174cae5f6928';

const file = (name: string, ageDays: number) => ({
  name,
  size: 100,
  mtimeMs: NOW - ageDays * DAY,
});

describe('collectRefs', () => {
  it('menangkap URL relatif, URL lengkap, dan nama tanpa awalan', () => {
    const refs = collectRefs(
      JSON.stringify({
        skbFileUrl: `/uploads/${A}.pdf`,
        full: `https://ams-api.armada.co.id/uploads/${B}.JPG`,
        name: `${C}.png`,
      }),
    );
    expect(refs.has(`${A}.pdf`)).toBe(true);
    expect(refs.has(`${B}.jpg`)).toBe(true);
    expect(refs.has(`${C}.png`)).toBe(true);
  });

  it('nama di akhir kalimat tetap dikenali lewat UUID-nya', () => {
    const refs = collectRefs(`lihat /uploads/${A}.pdf.`);
    expect(refs.has(A)).toBe(true);
  });
});

describe('classify', () => {
  const refs = collectRefs(`/uploads/${A}.pdf`);

  it('memilah dirujuk, yatim, terlalu baru, dan nama tidak standar', () => {
    const result = classify(
      [
        file(`${A}.pdf`, 30),
        file(`${B}.jpg`, 30),
        file(`${C}.png`, 2),
        file('logo-perusahaan.png', 30),
      ],
      refs,
      { now: NOW, minAgeDays: 7 },
    );
    expect(result.referenced).toBe(1);
    expect(result.orphans.map((f) => f.name)).toEqual([`${B}.jpg`]);
    expect(result.tooNew.map((f) => f.name)).toEqual([`${C}.png`]);
    expect(result.unknownNames.map((f) => f.name)).toEqual([
      'logo-perusahaan.png',
    ]);
  });

  it('nama berkas huruf besar tetap cocok dengan rujukan', () => {
    const result = classify([file(`${A.toUpperCase()}.PDF`, 30)], refs, {
      now: NOW,
      minAgeDays: 7,
    });
    expect(result.referenced).toBe(1);
    expect(result.orphans).toEqual([]);
  });
});

describe('looksSuspicious', () => {
  it('berhenti bila lebih dari separuh berkas (min. 20) tampak yatim', () => {
    expect(looksSuspicious(19, 20)).toBe(false);
    expect(looksSuspicious(20, 100)).toBe(false);
    expect(looksSuspicious(51, 100)).toBe(true);
  });
});

describe('karantina', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'uploads-cleanup-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('memindahkan berkas yatim ke folder karantina, bukan menghapus', () => {
    const uploads = join(root, 'uploads');
    mkdirSync(uploads);
    writeFileSync(join(uploads, `${B}.jpg`), 'x');
    writeFileSync(join(uploads, '.gitkeep'), '');
    expect(listUploads(uploads).map((f) => f.name)).toEqual([`${B}.jpg`]);

    const runDir = join(root, 'trash', 'run-1');
    moveToTrash(uploads, runDir, [`${B}.jpg`]);
    expect(existsSync(join(uploads, `${B}.jpg`))).toBe(false);
    expect(readdirSync(runDir)).toEqual([`${B}.jpg`]);
  });

  it('menghapus permanen hanya folder karantina yang sudah lewat masa simpan', () => {
    const trash = join(root, 'trash');
    mkdirSync(join(trash, 'lama'), { recursive: true });
    mkdirSync(join(trash, 'baru'), { recursive: true });
    const old = new Date(Date.now() - 31 * DAY);
    utimesSync(join(trash, 'lama'), old, old);

    expect(purgeTrash(trash, 30, Date.now())).toEqual(['lama']);
    expect(readdirSync(trash)).toEqual(['baru']);
  });
});
