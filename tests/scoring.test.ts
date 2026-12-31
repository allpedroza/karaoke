import test from 'node:test';
import { capture, targets } from './fixtures.mts';
import { assessLyrics } from '../backend/src/services/lyrics.ts';
import assert from 'node:assert/strict';
import { compareReference, EvaluationRequestSchema, hasVocalEvidence, scorePerformance, type EvaluateRequest } from '../backend/src/services/scoring.ts';
import { evaluateWithClaude } from '../backend/src/services/claude.ts';

const frames = (frequency = 440, count = 50) => Array.from({ length: count }, (_, i) => ({ time: i / 10, frequency, rms: frequency ? 0.12 : 0 }));
const reference = [{ start: 0, end: 5, frequency: 440, confidence: 1 }];
function input(frequency = 440, count = 50): EvaluateRequest {
  return {
    songCode: 'TEST', completed: true, recordingDuration: 5, transcription: 'teste vocal',
    pitchStats: { frames: frames(frequency, count), averageFrequency: frequency, pitchAccuracy: 100, pitchStability: 100, notesDetected: ['A4'], totalSamples: count, validSamples: frequency ? count : 0 },
  };
}

test('compara a nota correta, oitava e nota errada', () => {
  assert.equal(compareReference(frames(), reference, 0)?.pitch, 100);
  assert.equal(compareReference(frames(220), reference, 0)?.pitch, 100);
  assert.equal(compareReference(frames(466.16), reference, 0)?.pitch, 83);
  assert.equal(compareReference(frames(523.25), reference, 0)?.pitch, 0);
});
test('períodos sem dados e gravações parciais não recebem nota cheia', () => {
  assert.equal(compareReference(frames(440, 10), reference, 0)?.pitch, 20);
  const partial = scorePerformance(input(440, 10), reference);
  assert.equal(partial.provisional, true);
  assert.equal(partial.overallScore, null);
});
test('aplica o offset no mesmo sentido da barra de afinação', () => {
  const shifted = reference.map(note => ({ ...note, start: note.start + 2, end: note.end + 2 }));
  assert.equal(compareReference(frames(), shifted, 2)?.pitch, 100);
  assert.equal(compareReference(frames(), shifted, 0)?.pitch, 60);
});
test('silêncio, duplicatas e transcrição isolada não são evidência vocal', () => {
  assert.equal(hasVocalEvidence(frames(0)), false);
  assert.equal(hasVocalEvidence(Array(100).fill(frames()[0])), false);
  assert.throws(() => scorePerformance(input(0)), /voz suficiente/);
  assert.equal(EvaluationRequestSchema.safeParse({ songCode: 'TEST', transcription: 'texto' }).success, false);
});
test('rejeita frames impossíveis e payload não numérico', () => {
  const bad = input();
  bad.pitchStats.frames[0].frequency = -10;
  assert.equal(EvaluationRequestSchema.safeParse(bad).success, false);
});
test('dimensão ausente não é inventada; resultado fica provisório sem referência', () => {
  const data = { ...input(), transcription: '' };
  const result = scorePerformance(data);
  assert.equal(result.dimensions.lyrics.score, null);
  assert.equal(result.dimensions.pitch.score, null);
  assert.equal(result.provisional, true);
  assert.equal(result.overallScore, null);
  assert.equal(result.feedbackSource, 'local');
});
test('pontuação determinística, sem dependência da chave Claude', async () => {
  const prior = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const correct = capture();
    const result = await evaluateWithClaude({ ...correct, songTitle: 'Teste', artist: 'Teste', language: 'pt-BR', referenceNotes: targets });
    assert.deepEqual(result, scorePerformance(correct, targets));
    assert.equal(result.provisional, false);
    assert.equal(result.overallScore, 100);
  } finally {
    if (prior !== undefined) process.env.ANTHROPIC_API_KEY = prior;
  }
});

test('regressão: 3 s de tom puro sem mapa ou transcrição nunca viram nota geral', () => {
  const result = scorePerformance({ ...input(440, 30), transcription: '', recordingDuration: 3 });
  assert.equal(result.overallScore, null);
  assert.equal(result.confidence.level, 'low');
  assert.ok(result.confidence.reasons.some(r => r.includes('única altura')));
  assert.equal(result.provisional, true);
});
test('tom constante prolongado, mapa insuficiente e sinal excessivo bloqueiam a nota', () => {
  const steady = capture();
  steady.pitchStats.frames.forEach(frame => frame.frequency = 220);
  assert.equal(scorePerformance(steady, targets).overallScore, null);
  assert.equal(scorePerformance(capture(), [{ ...reference[0], end: 12 }]).overallScore, null);
  const clipped = capture();
  clipped.pitchStats.frames.forEach(frame => frame.rms = 0.99);
  assert.equal(scorePerformance(clipped, targets).overallScore, null);
  assert.equal(scorePerformance(capture(), targets.map(n => ({ ...n, confidence: 0.55 }))).overallScore, null);
});
test('desafinar reduz a nota em 40 pontos e mantém a confiança da medição', () => {
  const correct = scorePerformance(capture(), targets);
  const wrong = capture();
  wrong.pitchStats.frames.forEach(f => f.frequency *= 2 ** (3 / 12));
  const result = scorePerformance(wrong, targets);
  assert.equal(result.confidence.index, correct.confidence.index);
  assert.equal(result.confidence.level, 'high');
  assert.equal(result.dimensions.pitch.score, 0);
  assert.equal(result.dimensions.rhythm.score, 100);
  assert.equal(result.overallScore, 60);
});
test('atraso reduz ritmo, offset corrige e entradas extras são penalizadas', () => {
  const late = capture();
  late.pitchStats.frames.forEach(f => f.time += 0.4);
  assert.equal(scorePerformance(late, targets).dimensions.rhythm.score, 33);
  assert.equal(scorePerformance(late, targets, -0.4).dimensions.rhythm.score, 100);
  const extra = capture();
  extra.pitchStats.frames.slice(5, 10).forEach(f => f.frequency = 330);
  assert.ok(scorePerformance(extra, targets).dimensions.rhythm.score! < 100);
});
test('um quadro isolado não cria uma entrada, e a mesma oitava alternativa é aceita', () => {
  const data = capture();
  data.pitchStats.frames.forEach(f => f.frequency *= 2);
  assert.equal(scorePerformance(data, targets).overallScore, 100);
  data.pitchStats.frames[11].frequency = 330;
  assert.equal(scorePerformance(data, targets).dimensions.rhythm.score, 100);
});
test('pesos da nota, dinâmica independente de ganho e presença nas notas esperadas', () => {
  const data = capture();
  const normal = scorePerformance(data, targets);
  assert.deepEqual(Object.values(normal.dimensions).map(d => d.weight), [40, 25, 20, 10, 5]);
  data.pitchStats.frames.forEach(f => f.rms /= 2);
  assert.equal(scorePerformance(data, targets).dimensions.expression.score, normal.dimensions.expression.score);
  data.pitchStats.frames.forEach(f => f.rms = 0.08);
  assert.equal(scorePerformance(data, targets).overallScore, 95);
  data.pitchStats.frames.slice(0, 60).forEach(f => f.frequency = 0);
  assert.equal(scorePerformance(data, targets).dimensions.presence.score, 50);
});
test('limiares de cobertura, conclusão e transcrição controlam a elegibilidade', () => {
  for (const [count, level] of [[71, 'low'], [72, 'medium'], [95, 'medium'], [96, 'high']] as const) {
    const data = capture();
    data.pitchStats.frames.length = count;
    const result = scorePerformance(data, targets);
    assert.equal(result.confidence.level, level);
    assert.equal(result.overallScore === null, level === 'low');
    assert.equal(result.provisional, level !== 'high');
  }
  for (const change of [{ completed: false }, { transcription: '' }]) {
    const result = scorePerformance({ ...capture(), ...change }, targets);
    assert.equal(result.confidence.level, 'medium');
    assert.equal(result.provisional, true);
    assert.equal(result.overallScore, 100);
    assert.ok(result.confidence.reasons.length);
  }
});
test('letra local considera ordem, acentos, repetições, palavras extras e ausências', () => {
  const text = 'ação teste voz';
  assert.equal(assessLyrics('Acao, teste VOZ!', 10, text).score, 100);
  assert.equal(assessLyrics('voz teste ação', 10, text).score, 33);
  assert.equal(assessLyrics('ação ação teste voz', 10, text).score, 86);
  assert.equal(assessLyrics('ação teste', 10, text).score, 80);
  assert.equal(assessLyrics('', 10, text).score, null);
  assert.equal(assessLyrics('teste '.repeat(2001), 10, text).score, null);
  const wrong = scorePerformance(capture(), targets, 0, 'outras palavras');
  assert.equal(wrong.dimensions.lyrics.score, 0);
  assert.equal(wrong.overallScore, 80);
});

test('sem referência textual, uma única palavra repetida não basta para o ranking', () => {
  const result = scorePerformance({ ...capture(), transcription: 'ah ah ah ah ah' }, targets);
  assert.equal(result.dimensions.lyrics.score, null);
  assert.equal(result.provisional, true);
  assert.equal(scorePerformance(capture(), targets).dimensions.lyrics.estimated, true);
});

test('som fora dos trechos de referência não disfarça tom constante durante o canto', () => {
  const data = capture();
  data.pitchStats.frames.push(...frames(220).map(f => ({ ...f, time: f.time + 12 })));
  data.pitchStats.frames.slice(0, 120).forEach(f => f.frequency = 330);
  assert.equal(scorePerformance(data, targets).overallScore, null);
});

test('pequenas variações no tom e no tempo recebem crédito integral', () => {
  const data = capture();
  data.pitchStats.frames.forEach(f => { f.time += 0.2; f.frequency *= 2 ** (0.7 / 12); });
  assert.equal(scorePerformance(data, targets).dimensions.rhythm.score, 100);
  assert.equal(compareReference(frames(440 * 2 ** (-0.7 / 12)), reference, 0)?.pitch, 100);
  data.pitchStats.frames.forEach(f => { f.time += 0.4; });
  assert.equal(scorePerformance(data, targets).dimensions.rhythm.score, 0);
});

test('tempo de participação sem guia ignora silêncio, duplicatas, sinal saturado e tom fixo', () => {
  const data = capture();
  data.pitchStats.frames.slice(0, 30).forEach(f => { f.frequency = 0; f.rms = 0; });
  data.pitchStats.frames.push(...data.pitchStats.frames);
  const free = scorePerformance(data);
  assert.equal(free.vocalSeconds, 9);
  assert.equal(free.overallScore, null);
  assert.equal(free.provisional, true);
  assert.equal(scorePerformance(input(220, 100)).vocalSeconds, null);
  data.pitchStats.frames.forEach(f => { f.rms = 1; });
  assert.equal(scorePerformance(data).vocalSeconds, null);
});
