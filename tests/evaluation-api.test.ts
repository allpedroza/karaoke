import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';

test('API valida entrada, silêncio, catálogo e retorno sem Claude', async () => {
  // Banco isolado da sessão real e sem serviços externos.
  process.env.KARAOKE_DB_PATH = ':memory:';
  delete process.env.ANTHROPIC_API_KEY;
  const { evaluationRoutes } = await import('../backend/src/routes/evaluation.ts');
  const app = express();
  app.use(express.json());
  app.use('/api', evaluationRoutes);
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
    assert.equal(typeof success.body.overallScore, 'number');
    assert.equal((await post({ ...data, pitchStats: { ...data.pitchStats, frames: frames.map(f => ({ ...f, frequency: 0, rms: 0 })) } })).status, 422);
    assert.equal((await post({ songCode: '0001', transcription: 'teste' })).status, 400);
    assert.equal((await post({ ...data, songCode: 'inexistente' })).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
