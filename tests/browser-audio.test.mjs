// Teste de integração em Chromium, sem acessar YouTube, Claude ou músicas reais.
// A entrada do microfone é um sinal senoidal sintético utilizado para testar o detector.
import test from 'node:test';
import { scorePerformance } from '../backend/src/services/scoring.ts';
import { capture, targets } from './fixtures.mts';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

function signalWave(alternating = false) {
  const rate = 48000, seconds = 12;
  const bytes = rate * seconds * 2;
  const file = Buffer.alloc(44 + bytes);
  file.write('RIFF'); file.writeUInt32LE(36 + bytes, 4); file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate * 2, 28); file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(bytes, 40);
  for (let i = 0; i < rate * seconds; i++) {
    const frequency = alternating && Math.floor(i / rate) % 2 ? 220 : 440;
    file.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * frequency * i / rate)), 44 + i * 2);
  }
  return file;
}

test('captura real simulada, permissão negada, pausa, retry, fim único e liberação', { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'karaoke-mic-test-'));
  const wave = join(directory, 'test.wav');
  await writeFile(wave, signalWave());
  const cwd = process.cwd();
  process.chdir(join(cwd, 'frontend'));
  const server = await createServer({
    configFile: 'vite.config.ts', server: { host: '127.0.0.1', port: 4387, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      headless: true, executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wave}`],
    });
    const context = await browser.newContext({ permissions: ['microphone'] });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const requests = [];
    const rankingWrites = [];
    let guide = null, polls = 0;
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== '127.0.0.1' || url.pathname.includes('/sounds/')) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const json = (data, status = 200) => route.fulfill({ status, json: data });
      if (url.pathname === '/api/videos/search') return json([{
        id: 'other', code: 'NEXT', title: 'Outra música', thumbnail: '/microphone.svg',
        artist: 'Fixture', song: 'Outra música', language: 'pt-BR', genre: 'Teste', duration: '0:12',
      }]);
      if (url.pathname === '/api/melody/NEXT/prepare') return json({ status: 'missing' });
      if (url.pathname === '/api/videos/catalog') return json([{
        id: 'fixture', code: 'TEST', title: 'Teste de captura', thumbnail: '/microphone.svg',
        artist: 'Fixture', song: 'Teste de captura', language: 'pt-BR', genre: 'Teste', duration: '0:12',
      }]);
      if (url.pathname === '/api/melody/TEST/prepare') {
        if (!guide) return json({ status: 'missing' });
        if (route.request().method() === 'POST') return json({ status: 'processing' }, 202);
        polls++;
        return json({ status: 'completed' });
      }
      if (url.pathname === '/api/melody/TEST/guide') {
        guide = route.request().postDataJSON();
        return json({ status: 'completed' }, 201);
      }
      if (url.pathname === '/api/melody/TEST') {
        return json({ song_code: 'TEST', status: 'completed', notes: guide.notes, sync_offset: 0.5 });
      }
      if (url.pathname === '/api/videos/next-code') return json({ code: 'TEST' });
      if (url.pathname === '/api/rankings/session') { rankingWrites.push(route.request().postDataJSON()); return json({}); }
      if (url.pathname === '/api/evaluate') {
        requests.push(route.request().postDataJSON());
        if (requests.length === 1) return json({ error: 'Falha simulada' }, 503);
        // Primeiro ciclo usa a captura virtual (tom contínuo e sem mapa).
        if (requests.length === 2) return json(scorePerformance(requests[1]));
        // A resposta elegível usa uma fixture variada, separada do microfone virtual.
        return json({ ...scorePerformance(capture(), targets), rankingTicket: 'test-ticket' });
      }
      return json([]);
    });
    await page.addInitScript(() => {
      // Sem fullscreen para inspecionar os controles no navegador headless.
      Element.prototype.requestFullscreen = async () => { throw Error('fullscreen desabilitado no teste'); };
      let denied = true;
      window.micRequests = 0;
      window.testTracks = [];
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.micRequests++;
        if (denied) { denied = false; throw new DOMException('denied', 'NotAllowedError'); }
        const stream = await original(constraints);
        window.testTracks.push(...stream.getTracks());
        return stream;
      };
      window.SpeechRecognition = class {
        start() {}
        abort() { setTimeout(() => this.onend?.(), 10); }
        stop() {
          setTimeout(() => {
            this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'captura de teste' } }] });
            this.onend?.();
          }, 150);
        }
      };
      window.playerPlays = 0;
      window.YT = {
        PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
        Player: class {
          constructor(_node, { events }) {
            this.time = 0; this.from = null; this.events = events;
            window.endTestVideo = () => {
              this.pauseVideo();
              events.onStateChange({ data: 0 });
              events.onStateChange({ data: 0 }); // evento repetido não pode duplicar avaliação
            };
            setTimeout(() => events.onReady({ target: this }), 20);
          }
          playVideo() { window.playerPlays++; this.from = performance.now(); this.events.onStateChange({ data: 1 }); }
          pauseVideo() { this.time = this.getCurrentTime(); this.from = null; this.events.onStateChange({ data: 2 }); }
          getCurrentTime() { return this.time + (this.from === null ? 0 : (performance.now() - this.from) / 1000); }
          getDuration() { return 12; }
          seekTo(t) { this.time = t; this.from = null; }
          destroy() {}
        },
      };
    });
    await page.goto('http://127.0.0.1:4387/');
    const preparation = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/api/melody/TEST/prepare'));
    await page.getByRole('button', { name: /Teste de captura/ }).click();
    await preparation;
    await page.getByPlaceholder('Seu nome ou apelido').fill('Teste');
    await page.getByRole('button', { name: /Começar!/ }).click();
    await page.getByText(/Rodada livre!/).waitFor();
    await page.getByRole('button', { name: 'Começar a Cantar' }).click();
    await page.getByText(/Permissão do microfone negada/).waitFor();
    assert.equal(await page.evaluate(() => window.playerPlays), 0);
    await page.getByRole('button', { name: 'Cantar sem microfone' }).click();
    await page.getByText(/Sem microfone ·/).waitFor();
    assert.equal(await page.evaluate(() => window.micRequests), 1);
    assert.equal(await page.getByText(/Permissão do microfone negada/).count(), 0);
    await page.evaluate(() => window.endTestVideo());
    await page.getByText('Palmas para Teste!').waitFor();
    assert.equal(requests.length, 0);
    await page.getByRole('button', { name: 'Pedir bis' }).click();
    await page.getByRole('button', { name: 'Começar a Cantar' }).click();
    await page.getByText(/Microfone: nota A4 detectada/).waitFor({ timeout: 12000 });
    await page.waitForTimeout(1700);
    await page.getByRole('button', { name: 'Pausar', exact: true }).click();
    await page.waitForTimeout(2300);
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await page.waitForTimeout(1600);
    await page.getByRole('button', { name: 'Finalizar', exact: true }).click();
    await page.getByRole('button', { name: 'Avaliar Agora' }).click();
    await page.getByText('Falha simulada').waitFor();
    assert.equal(requests.length, 1);
    assert.ok(requests[0].pitchStats.validSamples >= 20);
    assert.ok(requests[0].recordingDuration < 5, 'pausa não conta na duração');
    assert.equal(requests[0].transcription, 'captura de teste', 'transcrição final tardia não se perde');
    assert.equal(requests[0].completed, false);
    assert.ok(await page.evaluate(() => window.testTracks.every(track => track.readyState === 'ended')));
    await page.getByRole('button', { name: 'Avaliar Agora' }).click();
    await page.getByText('Palmas para Teste!').waitFor();
    assert.deepEqual(requests[0], requests[1], 'retry preserva os dados finalizados');
    assert.equal(rankingWrites.length, 0);
    assert.equal(await page.getByText(/Confiança da avaliação/).isVisible(), false);
    assert.equal(await page.getByText(/de voz detectada/).count(), 0);
    assert.equal(await page.locator('.score-reveal').count(), 0);
    await page.getByText('Ver detalhes da avaliação').click();
    await page.getByText(/Confiança da avaliação baixa/).waitFor();
    await page.getByText(/Sem referência sincronizada/).waitFor();
    await page.getByText('Expressividade', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Pedir bis' }).click();
    await page.getByText(/Rodada livre!/).waitFor();
    await page.getByText('Configurar guia vocal').click();
    await page.getByLabel('Arquivo da guia vocal').setInputFiles({
      name: 'teste.wav', mimeType: 'audio/wav', buffer: signalWave(true),
    });
    await page.getByText(/Guia pronta!/).waitFor({ timeout: 10000 });
    assert.equal(polls, 1);
    assert.deepEqual(Object.keys(guide).sort(), ['duration', 'notes']);
    assert.equal(guide.notes.length, 12);
    assert.ok(Math.abs(guide.notes[0].frequency - 440) < 1);
    assert.ok(Math.abs(guide.notes[1].frequency - 220) < 1);
    await page.getByRole('button', { name: 'Começar a Cantar' }).click();
    await page.getByText(/Microfone: nota A4 detectada/).waitFor();
    await page.getByText('Siga a melodia').waitFor();
    await page.getByText(/Sync: .*0.5s/).waitFor();
    await page.waitForTimeout(1800);
    await page.evaluate(() => window.endTestVideo());
    await page.getByText('Palmas para Teste!').waitFor();
    await page.getByText('Nota da rodada').waitFor();
    await page.getByText(/12 s de voz detectada/).waitFor();
    assert.equal(await page.getByText(/Confiança da avaliação/).isVisible(), false);
    await page.getByText('Ver detalhes da avaliação').click();
    await page.getByText(/Confiança da avaliação alta/).waitFor();
    await page.getByText('Composição da nota').waitFor();
    assert.equal(requests.length, 3);
    assert.equal(requests[2].melodyOffset, 0.5);
    assert.equal(rankingWrites.length, 1);
    assert.deepEqual(rankingWrites[0], { playerName: 'Teste', songCode: 'TEST', rankingTicket: 'test-ticket' });
    assert.deepEqual(errors, []);
    assert.equal(requests[2].completed, true);
    assert.ok(requests[2].pitchStats.validSamples >= 10);
    assert.ok(await page.evaluate(() => window.testTracks.every(track => track.readyState === 'ended')));
    // Sem nome nem microfone, o vídeo e a fila continuam funcionando sem avaliação.
    const before = await page.evaluate(() => window.micRequests);
    await page.getByRole('button', { name: 'Escolher Outra Música' }).click();
    await page.getByRole('button', { name: /Teste de captura/ }).click();
    await page.getByRole('button', { name: /Começar!/ }).click();
    await page.getByRole('button', { name: 'Cantar sem microfone' }).click();
    await page.getByRole('button', { name: 'Pausar', exact: true }).click();
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await page.getByRole('button', { name: /Fila \(0/ }).click();
    await page.getByRole('button', { name: '+ Fila' }).click();
    await page.getByPlaceholder('Nome do cantor').fill('Dupla');
    await page.getByPlaceholder('Nome do cantor').press('Enter');
    await page.getByText('1/5 na fila').waitFor();
    await page.evaluate(() => window.endTestVideo());
    await page.getByText('Palmas pra galera!').waitFor();
    assert.equal(await page.getByText('Ver detalhes da avaliação').count(), 0);
    await page.getByRole('button', { name: /Próxima: Outra música/ }).click();
    await page.getByRole('button', { name: 'Cantar sem microfone' }).click();
    await page.getByRole('button', { name: 'Finalizar', exact: true }).click();
    await page.getByText('Palmas para Dupla!').waitFor();
    assert.equal(requests.length, 3);
    assert.equal(rankingWrites.length, 1);
    assert.equal(await page.evaluate(() => window.micRequests), before);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
    process.chdir(cwd);
    await rm(directory, { recursive: true, force: true });
  }
});
