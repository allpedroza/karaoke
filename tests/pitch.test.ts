import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch, frequencyToNote } from '../frontend/src/utils/pitch.ts';

for (const sampleRate of [44100, 48000]) {
  for (const frequency of [82.41, 220, 440, 880]) {
    test(`detecta ${frequency} Hz a ${sampleRate} Hz`, () => {
      const buffer = Float32Array.from({ length: 2048 }, (_, i) =>
        0.2 * Math.sin(2 * Math.PI * frequency * i / sampleRate));
      assert.ok(Math.abs(detectPitch(buffer, sampleRate).frequency - frequency) < 2);
    });
  }
}
test('silêncio, DC e ruído não são classificados como nota', () => {
  assert.equal(detectPitch(new Float32Array(2048), 48000).frequency, 0);
  assert.equal(detectPitch(new Float32Array(2048).fill(0.5), 48000).frequency, 0);
  let seed = 42;
  const noise = Float32Array.from({ length: 2048 }, () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 0.1;
  });
  assert.equal(detectPitch(noise, 48000).frequency, 0);
});
test('notas e cents corretos', () => {
  assert.deepEqual(frequencyToNote(440), { note: 'A4', cents: 0 });
  assert.deepEqual(frequencyToNote(220), { note: 'A3', cents: 0 });
});
