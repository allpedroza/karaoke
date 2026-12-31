import { z } from 'zod';
import { pitchCredit } from '../shared/pitch.js';
import { assessLyrics } from './lyrics.js';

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

export const WEIGHTS = { pitch: 40, rhythm: 25, lyrics: 20, presence: 10, expression: 5 } as const;
type Dimension = keyof typeof WEIGHTS;
export interface DimensionScore { score: number | null; detail: string; weight: number; estimated?: boolean }
export interface PerformanceEvaluation {
  overallScore: number | null;
  vocalSeconds: number | null;
  dimensions: Record<Dimension, DimensionScore>;
  confidence: { index: number; level: 'low' | 'medium' | 'high'; reasons: string[] };
  encouragement: string;
  provisional: boolean;
  feedbackSource: 'local' | 'claude';
}

const score = (value: number) => Math.round(Math.max(0, Math.min(100, value)));
const voiced = (frame: PitchFrame) => frame.frequency >= 60 && frame.rms >= 0.008;
const midi = (frequency: number) => 69 + 12 * Math.log2(frequency / 440);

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

// Um início após uma pausa ou uma mudança estável de pelo menos um semitom.
// Exige duas amostras consecutivas similares, ignorando picos de um quadro.
function onsets(bins: Map<number, number>) {
  const events: number[] = [];
  let previous = -Infinity, anchor = 0;
  for (const t of [...bins.keys()].sort((a, b) => a - b)) {
    const current = bins.get(t)!;
    const next = bins.get(t + 1);
    if (next === undefined || Math.abs(current - next) > 0.8) continue;
    const center = (current + next) / 2;
    if (t - previous > 3 || Math.abs(center - anchor) >= 0.85) {
      events.push(t);
      anchor = center;
    }
    previous = t;
  }
  return events;
}

// Pareamento um a um por distância. Tolerância de 200 ms, crédito parcial
// até 400 ms e penalidade por entradas ausentes ou em excesso.
function rhythmScore(target: number[], observed: number[]) {
  if (target.length < 3) return null;
  const available = new Set(observed);
  let credit = 0;
  const matched = new Set<number>();
  for (let distance = 0; distance <= 4; distance++) {
    for (const t of target) {
      if (matched.has(t)) continue;
      const found = available.has(t - distance) ? t - distance : t + distance;
      if (!available.delete(found)) continue;
      matched.add(t);
      credit += [1, 1, 1, 2 / 3, 1 / 3][distance];
    }
  }
  return score(200 * credit / (target.length + observed.length));
}

function referenceBins(reference: ReferenceNote[]) {
  const expected = new Map<number, ReferenceNote>();
  for (const note of reference) {
    if (!note || !Number.isFinite(note.start) || !Number.isFinite(note.end) ||
        !Number.isFinite(note.frequency) || note.frequency <= 0 || note.end <= note.start ||
        !Number.isFinite(note.confidence) || note.confidence < 0.5 || note.confidence > 1) continue;
    const start = Math.max(0, Math.ceil(note.start * 10));
    const end = Math.min(72000, Math.ceil(note.end * 10));
    for (let bin = start; bin < end; bin++) {
      const previous = expected.get(bin);
      if (!previous || note.confidence > previous.confidence) expected.set(bin, note);
    }
  }
  return expected;
}

export function isUsableGuide(notes: ReferenceNote[], duration: number) {
  const bins = referenceBins(notes);
  // Evite cadastrar trechos curtos cercados de silêncio como referência de uma faixa inteira.
  const voicedSeconds = bins.size / 10;
  if (voicedSeconds < Math.max(5, duration * 0.1)) return false;
  const pitches = new Map<number, number>();
  let confidence = 0;
  for (const [t, note] of bins) {
    pitches.set(t, midi(note.frequency));
    confidence += note.confidence;
  }
  return confidence / bins.size >= 0.6 && onsets(pitches).length >= 3
    && spread([...pitches.values()]) >= 0.35;
}

export function compareReference(frames: PitchFrame[], reference: ReferenceNote[], offset: number) {
  const observed = videoBins(frames, offset);
  const expected = referenceBins(reference);
  if (expected.size < 10) return null;
  const target = new Map<number, number>();
  const actual = new Map<number, number>();
  let sampled = 0, accuracy = 0, reliability = 0;
  const matchedVoice: PitchFrame[] = [];
  for (const [bin, note] of expected) {
    target.set(bin, midi(note.frequency));
    reliability += note.confidence;
    const frame = observed.get(bin);
    if (!frame) continue;
    sampled++;
    if (!voiced(frame)) continue;
    matchedVoice.push(frame);
    const semitones = 12 * Math.log2(frame.frequency / note.frequency);
    accuracy += pitchCredit(semitones);
  }
  if (sampled < 10) return null;
  for (const [bin, frame] of observed) {
    if (voiced(frame)) actual.set(bin, midi(frame.frequency));
  }
  return {
    pitch: score(100 * accuracy / expected.size),
    rhythm: rhythmScore(onsets(target), onsets(actual)),
    presence: score(100 * matchedVoice.length / expected.size),
    sampledRatio: sampled / expected.size,
    reliability: reliability / expected.size,
    matchedVoice,
  };
}

function spread(values: number[]) {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length * 0.9)] - values[Math.floor(values.length * 0.1)];
}

// Índice de suficiência da medição. A precisão das notas e o acerto das
// palavras não participam: é possível cantar desafinado com alta confiança.
function assessConfidence(aligned: ReturnType<typeof compareReference>, valid: PitchFrame[],
  completed: boolean, lyricsAvailable: boolean, hasLyricsReference: boolean) {
  const reasons: string[] = [];
  const evaluated = aligned?.matchedVoice ?? valid;
  const seconds = evaluated.length / 10;
  const constant = evaluated.length > 0 && spread(evaluated.map(f => midi(f.frequency))) < 0.35;
  const clipped = valid.filter(f => f.rms >= 0.95).length / valid.length > 0.2;
  const coverage = aligned?.sampledRatio ?? 0;
  const reliability = aligned?.reliability ?? 0;
  const presence = aligned?.presence ?? 0;
  if (!aligned) reasons.push('Sem mapa melódico utilizável ou sem sobreposição com a gravação.');
  else {
    if (coverage < 0.6) reasons.push('Menos de 60% da referência foi capturada.');
    if (reliability < 0.6) reasons.push('O mapa tem baixa confiabilidade de extração.');
    if (aligned.rhythm === null) reasons.push('O mapa precisa de pelo menos três entradas ou mudanças de nota estáveis.');
    if (presence < 25) reasons.push('Houve sinal vocal em menos de 25% dos trechos esperados.');
  }
  if (seconds < 5) reasons.push('São necessários pelo menos 5 segundos de sinal vocal em trechos avaliáveis.');
  if (constant) reasons.push('O sinal ficou praticamente em uma única altura. Verifique a entrada do microfone.');
  if (clipped) reasons.push('O nível de entrada ficou excessivo. Reduza o ganho do microfone.');
  const raw = score(30 * coverage + 25 * reliability + 20 * Math.min(1, seconds / 10)
    + 15 * Math.min(1, presence / 50) + (lyricsAvailable ? (hasLyricsReference ? 10 : 5) : 0));
  if (!reasons.length && raw < 65) reasons.push('A combinação de duração e cobertura ficou abaixo do mínimo para avaliar.');
  const blocked = reasons.length > 0;
  if (!completed) reasons.push('A gravação foi encerrada antes do fim do vídeo.');
  if (!lyricsAvailable) reasons.push('Não foi possível avaliar a letra. Confira o reconhecimento de voz.');
  if (aligned && coverage >= 0.6 && coverage < 0.8) reasons.push('O ranking exige pelo menos 80% de cobertura do mapa.');
  const index = Math.min(raw, blocked ? 64 : reasons.length ? 79 : 100);
  const level = index >= 80 ? 'high' : index >= 65 ? 'medium' : 'low';
  if (!reasons.length && level === 'medium') reasons.push('O ranking exige confiança de pelo menos 80/100.');
  return { index, level, reasons } as const;
}

export function scorePerformance(input: EvaluateRequest, reference: ReferenceNote[] = [],
  storedOffset = 0, referenceLyrics?: string): PerformanceEvaluation {
  const frames = input.pitchStats.frames;
  const unique = [...videoBins(frames, 0).values()];
  const valid = unique.filter(voiced);
  if (valid.length < 10) throw new Error('Não detectamos voz suficiente para avaliar. Verifique o microfone e tente novamente.');
  // Destaque de participação, independente de mapa, transcrição e ranking.
  // Conte tempo efetivamente detectado. Pausas, silêncio e amostras repetidas não somam.
  const vocalSeconds = valid.length >= 50 && spread(valid.map(f => midi(f.frequency))) >= 0.35
    && valid.filter(f => f.rms >= 0.95).length <= valid.length * 0.2
    ? Math.floor(valid.length / 10) : null;
  const aligned = compareReference(frames, reference, input.melodyOffset ?? storedOffset);
  const lyrics = assessLyrics(input.transcription, Math.max(input.recordingDuration, unique.length / 10), referenceLyrics);
  const confidence = assessConfidence(aligned, valid, input.completed, lyrics.score !== null, !lyrics.estimated);
  const vocalFrames = aligned?.matchedVoice ?? valid;
  const dynamics = vocalFrames.length >= 30 ? spread(vocalFrames.map(f => 20 * Math.log10(f.rms))) : null;
  const dimensions = {
    pitch: {
      weight: WEIGHTS.pitch, score: aligned?.pitch ?? null,
      detail: aligned ? 'Acertos nos instantes da melodia, com tolerância de 0,75 semitom. Outras oitavas são aceitas.'
        : 'Sem referência sincronizada para comparar a afinação.',
    },
    rhythm: {
      weight: WEIGHTS.rhythm, score: aligned?.rhythm ?? null,
      detail: aligned?.rhythm != null ? 'Compara entradas e mudanças de nota com o tempo da música. Há tolerância de 200 ms.'
        : 'Faltam entradas de referência para verificar o sincronismo.',
    },
    lyrics: { weight: WEIGHTS.lyrics, ...lyrics },
    presence: {
      weight: WEIGHTS.presence, score: aligned?.presence ?? score(100 * valid.length / unique.length),
      detail: aligned ? 'Proporção dos trechos de canto com sinal vocal detectado.'
        : 'Proporção da gravação com sinal tonal detectado, incluindo eventuais sons do ambiente.',
    },
    expression: {
      weight: WEIGHTS.expression, score: dynamics === null ? null : score(100 * dynamics / 12),
      detail: dynamics === null ? 'São necessários 3 segundos de sinal para medir a dinâmica.'
        : `Variação de intensidade de ${dynamics.toFixed(1)} dB entre os percentis 10 e 90. É uma estimativa de dinâmica vocal, sem inferir emoções.`,
    },
  };
  let sum = 0, weight = 0;
  for (const dimension of Object.values(dimensions)) {
    if (dimension.score === null) continue;
    sum += dimension.score * dimension.weight;
    weight += dimension.weight;
  }
  const overallScore = confidence.level === 'low' ? null : score(sum / weight);
  const freeMessage = vocalSeconds === null ? 'Quem vai puxar o próximo refrão?'
    : vocalSeconds >= 60 ? 'Passou um minuto soltando a voz! Agora chama a galera pro coro!'
    : dynamics !== null && dynamics >= 8 ? 'Do suave ao vozeirão! Vai rolar bis?'
    : 'Que tal chamar alguém pra dividir o próximo refrão?';
  return {
    overallScore, vocalSeconds, dimensions, confidence, provisional: confidence.level !== 'high', feedbackSource: 'local',
    encouragement: overallScore === null ? freeMessage
      : (aligned?.rhythm ?? 0) >= 80 ? 'Entrou no ritmo! Quem vem pro dueto?'
      : (aligned?.pitch ?? 0) >= 80 ? 'A voz encaixou na melodia! Vai rolar bis?'
      : 'O palco é seu! Na próxima, vale puxar um coro com a galera.',
  };
}
