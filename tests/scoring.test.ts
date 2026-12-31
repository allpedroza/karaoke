import test from 'node:test';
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
  assert.equal(compareReference(frames(466.16), reference, 0)?.pitch, 50);
  assert.equal(compareReference(frames(523.25), reference, 0)?.pitch, 0);
});
test('períodos sem dados e gravações parciais não recebem nota cheia', () => {
  assert.equal(compareReference(frames(440, 10), reference, 0)?.pitch, 20);
  const partial = scorePerformance(input(440, 10), reference);
  assert.equal(partial.provisional, true);
  assert.ok(partial.overallScore < 60);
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
  assert.ok(Number.isFinite(result.overallScore));
  assert.equal(result.feedbackSource, 'local');
});
test('pontuação determinística, sem dependência da chave Claude', async () => {
  const prior = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const correct = input();
    const result = await evaluateWithClaude({ ...correct, songTitle: 'Teste', artist: 'Teste', language: 'pt-BR', referenceNotes: reference });
    assert.deepEqual(result, scorePerformance(correct, reference));
    assert.equal(result.provisional, false);
    assert.ok(result.overallScore > scorePerformance(input(523.25), reference).overallScore);
  } finally {
    if (prior !== undefined) process.env.ANTHROPIC_API_KEY = prior;
  }
});
