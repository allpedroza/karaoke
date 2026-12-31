// Detector monofônico: autocorrelação normalizada, limitada à faixa vocal.
// O primeiro pico suficientemente alto evita escolher um múltiplo do período.
export function detectPitch(buffer: Float32Array, sampleRate: number) {
  const size = buffer.length;
  let mean = 0;
  for (const value of buffer) mean += value;
  mean /= size;
  let power = 0;
  for (const value of buffer) power += (value - mean) ** 2;
  const rms = Math.sqrt(power / size);
  const invalid = { frequency: 0, confidence: 0, rms };
  if (rms < 0.008) return invalid;

  const minLag = Math.max(2, Math.floor(sampleRate / 1100));
  const maxLag = Math.min(Math.floor(sampleRate / 60), Math.floor(size / 2) - 2);
  const correlations = new Float64Array(maxLag + 2);
  const windowSize = size - maxLag - 1;
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let cross = 0, left = 0, right = 0;
    for (let i = 0; i < windowSize; i++) {
      const a = buffer[i] - mean, b = buffer[i + lag] - mean;
      cross += a * b;
      left += a * a;
      right += b * b;
    }
    correlations[lag] = left && right ? cross / Math.sqrt(left * right) : 0;
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    const previous = correlations[lag - 1], peak = correlations[lag], next = correlations[lag + 1];
    if (peak < 0.85 || peak < previous || peak < next) continue;
    const denominator = previous - 2 * peak + next;
    const correction = denominator ? 0.5 * (previous - next) / denominator : 0;
    const frequency = sampleRate / (lag + correction);
    if (frequency >= 60 && frequency <= 1100) return { frequency, confidence: peak, rms };
  }
  return invalid;
}

export function frequencyToNote(frequency: number) {
  const midi = 69 + 12 * Math.log2(frequency / 440);
  const rounded = Math.round(midi);
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return { note: names[rounded % 12] + (Math.floor(rounded / 12) - 1), cents: Math.round((midi - rounded) * 100) };
}

// A barra ao vivo e o resultado dão a mesma margem para pequenas variações.
export function pitchCredit(semitones: number) {
  const distance = Math.abs(semitones - 12 * Math.round(semitones / 12));
  return Math.max(0, Math.min(1, (2.25 - distance) / 1.5));
}
