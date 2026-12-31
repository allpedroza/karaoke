import { z } from 'zod';

export const PitchFrameSchema = z.object({
  time: z.number().min(0).max(7200),
  frequency: z.number().min(0).max(1100).refine(v => v === 0 || v >= 60),
  rms: z.number().min(0).max(2),
});
export const EvaluationRequestSchema = z.object({
  songCode: z.string().trim().min(1).max(64),
  transcription: z.string().max(30000).default(''),
  pitchStats: z.object({
    frames: z.array(PitchFrameSchema).min(1).max(24000),
    averageFrequency: z.number().min(0).max(1100),
    pitchStability: z.number().min(0).max(100),
    pitchAccuracy: z.number().min(0).max(100),
    notesDetected: z.array(z.string().max(8)).max(100),
    totalSamples: z.number().int().min(1),
    validSamples: z.number().int().min(0),
  }),
  recordingDuration: z.number().positive().max(7200),
  melodyOffset: z.number().min(-60).max(60).optional(),
  completed: z.boolean().default(false),
});

export type PitchFrame = z.infer<typeof PitchFrameSchema>;
export type EvaluateRequest = z.infer<typeof EvaluationRequestSchema>;
export type PitchStats = EvaluateRequest['pitchStats'];

export interface ReferenceNote { start: number; end: number; frequency: number; confidence: number }
export interface DimensionScore { score: number | null; detail: string }
export interface PerformanceEvaluation {
  overallScore: number;
  dimensions: { pitch: DimensionScore; lyrics: DimensionScore; energy: DimensionScore };
  encouragement: string;
  provisional: boolean;
  feedbackSource: 'local' | 'claude';
}

const clamp = (value: number) => Math.max(0, Math.min(100, value));
const score = (value: number) => Math.round(clamp(value));
const voiced = (frame: PitchFrame) => frame.frequency >= 60 && frame.rms >= 0.008;

// Um frame por décimo do segundo do vídeo. Duplicatas não aumentam a pontuação.
function videoBins(frames: PitchFrame[], offset: number) {
  const bins = new Map<number, PitchFrame>();
  for (const frame of frames) {
    const time = frame.time + offset;
    if (time >= 0 && time <= 7200) bins.set(Math.round(time * 10), frame);
  }
  return bins;
}

export function hasVocalEvidence(frames: PitchFrame[]) {
  return [...videoBins(frames, 0).values()].filter(voiced).length >= 10;
}

// Referência existente no catálogo, sem inferir ou gerar notas ausentes.
// Aceita a mesma classe de altura em outra oitava, não uma tonalidade arbitrária.
export function compareReference(frames: PitchFrame[], reference: ReferenceNote[], offset: number) {
  const observed = videoBins(frames, offset);
  const expected = new Map<number, ReferenceNote>();
  for (const note of reference) {
    if (!Number.isFinite(note.start) || !Number.isFinite(note.end) ||
        !Number.isFinite(note.frequency) || note.frequency <= 0 || note.end <= note.start) continue;
    const start = Math.max(0, Math.ceil(note.start * 10));
    const end = Math.min(72000, Math.ceil(note.end * 10));
    for (let bin = start; bin < end; bin++) {
      const previous = expected.get(bin);
      if (!previous || note.confidence > previous.confidence) expected.set(bin, note);
    }
  }
  if (expected.size < 10) return null;
  let sampled = 0, voicedCount = 0, accuracy = 0;
  for (const [bin, note] of expected) {
    const frame = observed.get(bin);
    if (!frame) continue;
    sampled++;
    if (!voiced(frame)) continue;
    voicedCount++;
    const semitones = 12 * Math.log2(frame.frequency / note.frequency);
    const diff = Math.abs(semitones - Math.round(semitones / 12) * 12);
    // Tolerância de 50 cents; nota vizinha não equivale à referência.
    accuracy += Math.max(0, 1 - Math.max(0, diff - 0.5) / 1.0);
  }
  if (sampled < 10) return null;
  return {
    pitch: score(100 * accuracy / expected.size),
    presence: score(100 * voicedCount / expected.size),
    sampledRatio: sampled / expected.size,
  };
}

export function scorePerformance(input: EvaluateRequest, reference: ReferenceNote[] = [], storedOffset = 0): PerformanceEvaluation {
  const frames = input.pitchStats.frames;
  if (!hasVocalEvidence(frames)) throw new Error('Não detectamos voz suficiente para avaliar. Verifique o microfone e tente novamente.');
  const unique = [...videoBins(frames, 0).values()];
  const valid = unique.filter(voiced);
  const aligned = compareReference(frames, reference, input.melodyOffset ?? storedOffset);
  const presence = aligned?.presence ?? score(100 * valid.length / unique.length);
  // Sem mapa: proxy de proximidade a notas temperadas, não acerto da música.
  const tempering = 100 - 2 * valid.reduce((sum, frame) => {
    const midi = 69 + 12 * Math.log2(frame.frequency / 440);
    return sum + Math.abs(midi - Math.round(midi)) * 100;
  }, 0) / valid.length;
  const pitch = aligned?.pitch ?? null;
  const words = input.transcription.trim().split(/\s+/).filter(word => /\p{L}/u.test(word)).length;
  const lyrics = words ? score(100 * words / Math.max(1, input.recordingDuration / 60 * 20)) : null;
  const dimensions: PerformanceEvaluation['dimensions'] = {
    pitch: {
      score: pitch,
      detail: aligned
        ? 'Afinação comparada às notas de referência nos respectivos instantes; oitavas alternativas são aceitas.'
        : `Sem referência sincronizada, o tom da música não é avaliável. Proximidade às notas temperadas: ${score(tempering)}/100 (diagnóstico, fora da nota).`,
    },
    lyrics: {
      score: lyrics,
      detail: lyrics === null
        ? 'Sem transcrição confiável. Esta dimensão não contribui para a nota.'
        : `Foram reconhecidas ${words} palavras. A nota estima cobertura pela duração; não verifica a letra original.`,
    },
    energy: {
      score: presence,
      detail: 'Estimativa de participação pela presença de sinal vocal; não mede emoção nem identifica múltiplos cantores.',
    },
  };
  const weights = { pitch: 0.45, lyrics: 0.35, energy: 0.20 } as const;
  let sum = 0, weight = 0;
  for (const key of Object.keys(weights) as Array<keyof typeof weights>) {
    const value = dimensions[key].score;
    if (value !== null) { sum += value * weights[key]; weight += weights[key]; }
  }
  const overallScore = score(sum / weight);
  const provisional = !aligned || aligned.sampledRatio < 0.8 || lyrics === null || !input.completed;
  return {
    overallScore, dimensions, provisional, feedbackSource: 'local',
    encouragement: overallScore >= 80 ? 'Mandou bem! Continue soltando a voz.' : 'Continue cantando e se divertindo. Cada tentativa ajuda a melhorar!',
  };
}
