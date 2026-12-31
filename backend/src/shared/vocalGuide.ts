import { detectPitch, frequencyToNote } from './pitch.js';

export const GUIDE_RATE = 12000;
export const GUIDE_LIMIT = 15 * 60;
export interface GuideNote { start: number; end: number; frequency: number; note: string; confidence: number }

// A entrada é uma guia de voz isolada fornecida pelo usuário, mono e a 12 kHz.
// O eixo temporal inclui introduções e pausas para coincidir com o vídeo.
export async function analyzeGuide(samples: Float32Array, signal?: AbortSignal) {
  const duration = samples.length / GUIDE_RATE;
  if (duration > GUIDE_LIMIT) throw new Error('A guia deve ter no máximo 15 minutos.');
  const notes: GuideNote[] = [];
  const hop = GUIDE_RATE / 10;
  let active: GuideNote | undefined;
  let count = 0;
  for (let i = 0; i + hop <= samples.length; i += hop) {
    // Ceda a thread periodicamente no servidor e no navegador.
    if (i % (40 * hop) === 0) await new Promise(resolve => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    const { frequency, confidence } = detectPitch(samples.subarray(i + 88, i + 1112), GUIDE_RATE);
    if (!frequency) { active = undefined; continue; }
    const { note } = frequencyToNote(frequency);
    if (!active || active.note !== note) {
      active = { start: i / GUIDE_RATE, end: (i + hop) / GUIDE_RATE, note, frequency, confidence: Math.min(1, confidence) };
      notes.push(active);
      count = 1;
    } else {
      active.end = (i + hop) / GUIDE_RATE;
      count++;
      active.frequency += (frequency - active.frequency) / count;
      active.confidence += (Math.min(1, confidence) - active.confidence) / count;
    }
  }
  return { duration, notes: notes.filter(n => Math.round((n.end - n.start) * 10) >= 2) };
}
