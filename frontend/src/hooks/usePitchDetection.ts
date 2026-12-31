import { useState, useRef, useCallback, useEffect } from 'react';
import { PitchStats, PitchFrame } from '../types';
import { detectPitch, frequencyToNote } from '../utils/pitch';

interface PitchData extends PitchFrame {
  note: string;
  cents: number;
}

export function usePitchDetection() {
  const [currentPitch, setCurrentPitch] = useState<PitchData | null>(null);
  const [pitchStats, setPitchStats] = useState<PitchStats | null>(null);
  const history = useRef<PitchData[]>([]);
  const context = useRef<AudioContext | null>(null);
  const source = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const timer = useRef<number | null>(null);
  const paused = useRef(false);

  const release = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    source.current?.disconnect();
    source.current = null;
    analyser.current = null;
    if (context.current && context.current.state !== 'closed') {
      void context.current.close().catch(() => {});
    }
    context.current = null;
  }, []);

  const startAnalysis = useCallback((stream: MediaStream, audioContext: AudioContext, getVideoTime: () => number | null) => {
    release();
    context.current = audioContext;
    history.current = [];
    paused.current = false;
    setCurrentPitch(null);
    setPitchStats(null);
    analyser.current = audioContext.createAnalyser();
    analyser.current.fftSize = 2048;
    source.current = audioContext.createMediaStreamSource(stream);
    source.current.connect(analyser.current);
    const buffer = new Float32Array(analyser.current.fftSize);
    // Frequência limitada para reduzir CPU e produzir amostras comparáveis.
    timer.current = window.setInterval(() => {
      const time = getVideoTime();
      if (paused.current || time === null || !analyser.current || audioContext.state !== 'running') {
        setCurrentPitch(null);
        return;
      }
      analyser.current.getFloatTimeDomainData(buffer);
      const { frequency, rms } = detectPitch(buffer, audioContext.sampleRate);
      const pitch: PitchData = {
        time, frequency, rms,
        ...(frequency ? frequencyToNote(frequency) : { note: '', cents: 0 }),
      };
      history.current.push(pitch);
      setCurrentPitch(frequency ? pitch : null);
    }, 100);
  }, [release]);

  const stopAnalysis = useCallback((): PitchStats => {
    release();
    const frames = history.current;
    const valid = frames.filter(frame => frame.frequency > 0);
    const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    const deviations = valid.slice(1).flatMap((frame, i) =>
      frame.note === valid[i].note && frame.time - valid[i].time <= 0.25
        ? [Math.abs(frame.cents - valid[i].cents)] : []);
    const stats: PitchStats = {
      averageFrequency: Math.round(mean(valid.map(frame => frame.frequency))),
      pitchStability: deviations.length ? Math.round(Math.max(0, 100 - 2 * mean(deviations))) : 0,
      notesDetected: [...new Set(valid.map(frame => frame.note))],
      // Sem referência: mede somente proximidade ao semitom temperado.
      pitchAccuracy: valid.length ? Math.round(Math.max(0, 100 - 2 * mean(valid.map(frame => Math.abs(frame.cents))))) : 0,
      totalSamples: frames.length,
      validSamples: valid.length,
      frames: frames.map(({ time, frequency, rms }) => ({ time, frequency, rms })),
    };
    setCurrentPitch(null);
    setPitchStats(stats);
    return stats;
  }, [release]);

  const pauseAnalysis = useCallback(() => { paused.current = true; setCurrentPitch(null); }, []);
  const resumeAnalysis = useCallback(() => { paused.current = false; }, []);
  const resetAnalysis = useCallback(() => {
    release();
    history.current = [];
    setCurrentPitch(null);
    setPitchStats(null);
  }, [release]);

  useEffect(() => release, [release]);

  return { currentPitch, pitchStats, startAnalysis, stopAnalysis, pauseAnalysis, resumeAnalysis, resetAnalysis };
}
