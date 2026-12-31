import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { KaraokeSong } from '../data/songCatalog.js';
import db, { hasMelodyMap, saveMelodyMap } from '../data/database.js';
import { analyzeGuide, GUIDE_LIMIT, GUIDE_RATE } from '../shared/vocalGuide.js';
import { frequencyToNote } from '../shared/pitch.js';
import { isUsableGuide } from './scoring.js';

const GuideSchema = z.object({
  duration: z.number().positive().max(GUIDE_LIMIT),
  notes: z.array(z.object({
    start: z.number().min(0), end: z.number().positive().max(GUIDE_LIMIT),
    frequency: z.number().min(60).max(1100), confidence: z.number().min(0.5).max(1),
  })).min(3).max(GUIDE_LIMIT * 10),
});

export type GuideState =
  | { status: 'completed' | 'processing' | 'missing' }
  | { status: 'error'; message: string };

const jobs = new Set<string>();
const failures = new Map<string, string>();
let queue = Promise.resolve();
const run = promisify(execFile);

export function guideStatus(code: string): GuideState {
  if (hasMelodyMap(code)) return { status: 'completed' };
  if (jobs.has(code)) return { status: 'processing' };
  const message = failures.get(code);
  if (message) return { status: 'error', message };
  return { status: 'missing' };
}

// Só publique mapas completos. Nunca substitua uma referência importada ou
// um ajuste de sincronização que tenha chegado enquanto o processo rodava.
export function publishGuide(song: KaraokeSong, data: unknown): GuideState {
  const parsed = GuideSchema.safeParse(data);
  const invalid: GuideState = { status: 'error', message: 'Guia insuficiente. Use a voz isolada, com a duração completa, ao menos 10% de canto detectável e três entradas ou mudanças de nota.' };
  if (!parsed.success) return invalid;
  const { duration, notes } = parsed.data;
  const [minutes, seconds] = song.duration.split(':').map(Number);
  const expectedDuration = minutes * 60 + seconds;
  if (expectedDuration > 0 && Math.abs(duration - expectedDuration) > Math.max(20, expectedDuration * 0.2)) {
    return { status: 'error', message: 'A duração da guia difere da música. Confira a versão e mantenha a introdução e as pausas.' };
  }
  if (notes.some((n, i) => n.end > duration || n.start >= n.end || (i > 0 && n.start < notes[i - 1].end))) return invalid;
  if (!isUsableGuide(notes, duration)) return invalid;
  const normalized = notes.map(n => ({ ...n, note: frequencyToNote(n.frequency).note }));
  db.transaction(() => {
    if (!hasMelodyMap(song.code)) saveMelodyMap(song.code, song.song + ' - ' + song.artist, duration, normalized);
  }).immediate();
  failures.delete(song.code);
  return { status: 'completed' };
}

async function findGuide(code: string) {
  const directory = process.env.KARAOKE_GUIDES_DIR;
  if (!directory || !/^[a-zA-Z0-9_-]+$/.test(code)) return;
  for (const extension of ['wav', 'flac', 'mp3', 'm4a', 'ogg']) {
    const path = join(directory, code + '.' + extension);
    try {
      if ((await stat(path)).isFile()) return path;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
}

async function extract(song: KaraokeSong, path: string) {
  if (hasMelodyMap(song.code)) return;
  const { stdout } = await run('ffmpeg', [
    '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'wav,flac,mp3,mov,ogg',
    '-i', path, '-map', '0:a:0', '-t', String(GUIDE_LIMIT + 1), '-ac', '1', '-ar', String(GUIDE_RATE),
    '-f', 'f32le', 'pipe:1',
  ], { encoding: 'buffer', timeout: 90000, maxBuffer: (GUIDE_LIMIT + 2) * GUIDE_RATE * 4 });
  const samples = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length));
  const result = publishGuide(song, await analyzeGuide(samples));
  if (result.status === 'error') failures.set(song.code, result.message);
}

// Uma extração por vez para não disputar CPU com o microfone. Estados
// transitórios vivem apenas no processo e são recuperáveis após reiniciar.
export async function prepareGuide(song: KaraokeSong): Promise<GuideState> {
  const code = song.code;
  const current = guideStatus(code);
  if (current.status === 'completed' || current.status === 'processing') return current;
  failures.delete(code);
  let path: string | undefined;
  try {
    path = await findGuide(code);
  } catch {
    return { status: 'error', message: 'Não foi possível ler a pasta de guias.' };
  }
  if (!path || jobs.has(code) || hasMelodyMap(code)) return guideStatus(code);
  jobs.add(code);
  const file = path;
  queue = queue.then(() => extract(song, file)).catch(() => {
    failures.set(code, 'Falha ao ler a guia local. Confira o arquivo e a instalação do FFmpeg.');
  }).finally(() => { jobs.delete(code); });
  return { status: 'processing' };
}

export function warmGuide(song: KaraokeSong) {
  void prepareGuide(song).catch(() => console.warn('Não foi possível preparar a guia', song.code));
}

export function preparingGuide(code: string) { return jobs.has(code); }
