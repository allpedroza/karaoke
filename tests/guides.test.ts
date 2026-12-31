import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import Database from 'better-sqlite3';
import { analyzeGuide, GUIDE_RATE } from '../backend/src/shared/vocalGuide.ts';

function synthetic(seconds: number) {
  const samples = new Float32Array(GUIDE_RATE * seconds);
  for (let i = GUIDE_RATE; i < samples.length; i++) {
    const hz = Math.floor(i / GUIDE_RATE) % 2 ? 220 : 440;
    samples[i] = 0.25 * Math.sin(2 * Math.PI * hz * i / GUIDE_RATE);
  }
  return samples;
}

test('detector de guia preserva silêncio inicial, duração, frequências e cancelamento', async () => {
  const map = await analyzeGuide(synthetic(12));
  assert.equal(map.duration, 12);
  assert.equal(map.notes.length, 11);
  assert.equal(map.notes[0].start, 1);
  assert.equal(map.notes.at(-1)?.end, 12);
  assert.ok(Math.abs(map.notes[0].frequency - 220) < 1);
  assert.ok(Math.abs(map.notes[1].frequency - 440) < 1);
  assert.deepEqual((await analyzeGuide(new Float32Array(GUIDE_RATE))).notes, []);
  await assert.rejects(analyzeGuide(synthetic(1), AbortSignal.abort()), { name: 'AbortError' });
});

test('preparação local, fila, persistência, deduplicação e recuperação de falhas', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'karaoke-local-'));
  process.env.KARAOKE_GUIDES_DIR = dir;
  process.env.KARAOKE_DB_PATH = join(dir, 'guides.db');
  const { default: melody } = await import('../backend/src/routes/melody.ts');
  const { videosRoutes } = await import('../backend/src/routes/videos.ts');
  const { default: queue } = await import('../backend/src/routes/queue.ts');
  const { default: db } = await import('../backend/src/data/database.ts');
  const app = express();
  app.use(express.json());
  app.use('/melody', melody);
  app.use('/queue', queue);
  app.use('/videos', videosRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = async (url: string, method = 'GET', body?: unknown) => {
    const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const poll = async (code: string) => {
    for (let i = 0; i < 200; i++) {
      const { data } = await request('/melody/' + code + '/prepare');
      if (data.status === 'completed' || data.status === 'error') return data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('A preparação excedeu o prazo do teste');
  };
  try {
    assert.equal((await request('/melody/9999/prepare', 'POST')).status, 404);
    assert.equal((await request('/melody/0001/prepare', 'POST')).data.status, 'missing');
    assert.equal((await request('/melody/0001', 'GET')).status, 404);
    const map = await analyzeGuide(synthetic(12));
    assert.equal((await request('/melody/0001/guide', 'POST', map)).status, 422, 'versão curta');
    assert.equal((await request('/melody/0001/guide', 'POST', { ...map, duration: 170 })).status, 422, 'trecho isolado');
    const full = await analyzeGuide(synthetic(170));
    assert.equal((await request('/melody/0001/guide', 'POST', { ...full, notes: [] })).status, 422);
    assert.equal((await request('/melody/0001/guide', 'POST', { ...full, notes: full.notes.map(n => ({ ...n, frequency: 440 })) })).status, 422);
    assert.equal((await request('/melody/0001/guide', 'POST', full)).status, 201);
    assert.equal((await request('/melody/0001/guide', 'POST', full)).status, 409);
    const catalog = (await request('/videos/catalog')).data;
    assert.equal(catalog.find((v: any) => v.code === '0001').hasMelodyMap, true);
    assert.equal(catalog.find((v: any) => v.code === '0002').hasMelodyMap, false);
    assert.equal((await request('/videos/search?q=0001')).data[0].hasMelodyMap, true);
    assert.equal((await request('/melody/0001/sync-offset', 'PUT', { syncOffset: 1.5 })).status, 200);
    assert.equal((await request('/melody/0001/prepare', 'POST')).data.status, 'completed');
    assert.equal((await request('/melody/0001')).data.sync_offset, 1.5);
    await t.test('extração com FFmpeg real e banco reaberto', async sub => {
      try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); }
      catch { sub.skip('FFmpeg não instalado'); return; }
      const wave = join(dir, '0002.wav');
      await writeFile(wave, 'arquivo inválido');
      assert.equal((await request('/melody/0002/prepare', 'POST')).status, 202);
      assert.equal((await poll('0002')).status, 'error');
      assert.equal((await request('/melody/0002')).status, 404);
      execFileSync('ffmpeg', ['-v','error','-y','-f','f32le','-ar',String(GUIDE_RATE),'-ac','1','-i','pipe:0',wave],
        { input: Buffer.from(synthetic(230).buffer) });
      const add = await request('/queue', 'POST', { songCode: '0002', singerName: 'Teste' });
      assert.equal(add.status, 201);
      const simultaneous = await Promise.all(Array.from({length: 4}, () => request('/melody/0002/prepare', 'POST')));
      assert.ok(simultaneous.every(r => r.status === 202));
      const ready = await poll('0002');
      assert.equal(ready.status, 'completed', ready.message);
      const saved = (await request('/melody/0002')).data;
      assert.equal(saved.notes.length, 229);
      assert.equal(saved.duration, 230);
      assert.equal(saved.notes[0].start, 1);
      await rm(wave);
      assert.equal((await request('/melody/0002/prepare', 'POST')).data.status, 'completed');
      assert.deepEqual((await request('/melody/0002')).data, saved);
      const reopened = new Database(process.env.KARAOKE_DB_PATH, { readonly: true });
      try {
        const rows = reopened.prepare('SELECT id, song_code, total_notes FROM melody_maps ORDER BY id').all();
        assert.deepEqual(rows, [{ id: 1, song_code: '0001', total_notes: 169 }, { id: 2, song_code: '0002', total_notes: 229 }]);
      } finally { reopened.close(); }
      const stats = (await request('/melody/stats')).data;
      assert.equal(stats.processed, 2);
      assert.equal(stats.pending, stats.total - 2);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
