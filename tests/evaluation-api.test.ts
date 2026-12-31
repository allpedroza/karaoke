import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { capture, targets } from './fixtures.mts';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

test('API valida entrada, silêncio, catálogo e retorno sem Claude', async () => {
  // Banco isolado da sessão real e sem serviços externos.
  process.env.KARAOKE_DB_PATH = ':memory:';
  delete process.env.ANTHROPIC_API_KEY;
  const { evaluationRoutes } = await import('../backend/src/routes/evaluation.ts');
  const { saveMelodyMap } = await import('../backend/src/data/database.ts');
  const { rankingsRoutes } = await import('../backend/src/routes/rankings.ts');
  const lyricsDir = await mkdtemp(join(tmpdir(), 'karaoke-lyrics-'));
  process.env.KARAOKE_LYRICS_DIR = lyricsDir;
  const app = express();
  app.use(express.json());
  app.use('/api', evaluationRoutes);
  app.use('/api/rankings', rankingsRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/evaluate`;
    const post = async (body: unknown) => {
      const result = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: result.status, body: await result.json() };
    };
    const frames = Array.from({ length: 30 }, (_, i) => ({ time: i / 10, frequency: 440, rms: 0.1 }));
    const data = {
      songCode: '0001', transcription: 'teste vocal', recordingDuration: 3, completed: false,
      pitchStats: { averageFrequency: 440, pitchAccuracy: 100, pitchStability: 100, notesDetected: ['A4'], totalSamples: 30, validSamples: 30, frames },
    };
    const success = await post(data);
    assert.equal(success.status, 200);
    assert.equal(success.body.provisional, true);
    assert.equal(success.body.feedbackSource, 'local');
    assert.equal(success.body.overallScore, null);
    assert.equal(success.body.confidence.level, 'low');
    assert.equal(success.body.rankingTicket, undefined);
    assert.equal((await post({ ...data, pitchStats: { ...data.pitchStats, frames: frames.map(f => ({ ...f, frequency: 0, rms: 0 })) } })).status, 422);
    assert.equal((await post({ songCode: '0001', transcription: 'teste' })).status, 400);
    assert.equal((await post({ ...data, songCode: 'inexistente' })).status, 404);
    await writeFile(join(lyricsDir, '0001.txt'), 'Teste de áudio no microfone');
    saveMelodyMap('0001', 'Teste', 12, targets);
    const eligible = await post(capture());
    assert.equal(eligible.body.confidence.level, 'high');
    assert.equal(eligible.body.overallScore, 100);
    assert.match(eligible.body.dimensions.lyrics.detail, /5 de 5/);
    assert.equal(typeof eligible.body.rankingTicket, 'string');
    const partial = await post({ ...capture(), completed: false });
    assert.equal(partial.body.confidence.level, 'medium');
    assert.equal(partial.body.rankingTicket, undefined);
    const rank = (ticket?: string) => fetch(base.replace('/evaluate', '/rankings/session'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName: 'Teste', songCode: '0001', rankingTicket: ticket, score: 2 }),
    });
    assert.equal((await rank()).status, 400);
    assert.equal((await rank('invalid')).status, 422);
    const ranked = await rank(eligible.body.rankingTicket);
    assert.equal(ranked.status, 200);
    assert.equal((await ranked.json()).score, 100);
    assert.equal((await rank(eligible.body.rankingTicket)).status, 422);
  } finally {
    await rm(lyricsDir, { recursive: true, force: true });
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
