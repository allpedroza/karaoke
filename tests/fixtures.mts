import type { EvaluateRequest } from '../backend/src/services/scoring.ts';

// Sinal de teste alternado, sem música ou dados de usuário.
export const targets = Array.from({ length: 6 }, (_, i) => ({
  start: i * 2, end: i * 2 + 2, frequency: i % 2 ? 330 : 220, confidence: 1, note: i % 2 ? 'E4' : 'A3',
}));
export function capture(): EvaluateRequest {
  const frames = Array.from({ length: 120 }, (_, i) => ({
    time: i / 10, frequency: targets[Math.floor(i / 20)].frequency, rms: i % 20 < 10 ? 0.04 : 0.16,
  }));
  return {
    songCode: '0001', transcription: 'teste de áudio no microfone', completed: true, recordingDuration: 12,
    pitchStats: { frames, totalSamples: 120, validSamples: 120, averageFrequency: 275,
      pitchStability: 100, pitchAccuracy: 100, notesDetected: ['A3', 'E4'] },
  };
}
