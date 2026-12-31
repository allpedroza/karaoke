import { useState, useEffect, useCallback } from 'react';
import { MelodyMap, MelodyNote } from '../types';
import { importGuide, requestGuide } from '../services/guide';
import { getMelodyMap } from '../services/api';

interface UseMelodyMapReturn {
  melodyMap: MelodyMap | null;
  isLoading: boolean;
  preparing: boolean;
  importing: boolean;
  retry: () => void;
  attach: (file: File) => void;
  error: string | null;
  // Retorna as notas visíveis na janela de tempo atual
  getVisibleNotes: (currentTime: number, windowSize: number) => MelodyNote[];
  // Retorna a nota que deveria estar sendo cantada no momento
  getCurrentNote: (currentTime: number) => MelodyNote | null;
  // Verifica se o melody map está disponível
  isAvailable: boolean;
}

export function useMelodyMap(songCode: string): UseMelodyMapReturn {
  const [melodyMap, setMelodyMap] = useState<MelodyMap | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [attempt, setAttempt] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    const deadline = Date.now() + 120000;
    setMelodyMap(null);
    setIsLoading(true);
    setPreparing(false);
    setImporting(!!file);
    setError(null);

    async function check(start: boolean) {
      try {
        if (start && file) await importGuide(songCode, file, signal);
        const state = await requestGuide(songCode, start, signal);
        if (signal.aborted) return;
        if (state === 'processing') {
          if (Date.now() >= deadline) throw new Error('A guia continua em preparação. Consulte novamente em instantes.');
          setPreparing(true);
          timer = window.setTimeout(() => void check(false), 1500);
          return;
        }
        if (state === 'completed') {
          const map = await getMelodyMap(songCode);
          if (signal.aborted) return;
          if (!map?.notes.length) throw new Error('O mapa salvo não contém notas utilizáveis.');
          setMelodyMap(map);
        }
      } catch (err) {
        if (signal.aborted) return;
        setError(err instanceof Error && err.name === 'Error' ? err.message : 'Não foi possível ler a guia. Verifique o arquivo e tente novamente.');
      }
      setPreparing(false);
      setImporting(false);
      setIsLoading(false);
    }
    void check(true);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [songCode, attempt, file]);

  // Retorna notas visíveis numa janela de tempo
  // windowSize: quantos segundos à frente mostrar
  const getVisibleNotes = useCallback(
    (currentTime: number, windowSize: number): MelodyNote[] => {
      if (!melodyMap || !melodyMap.notes) return [];

      // Mostra notas de 1 segundo antes até windowSize segundos à frente
      const startTime = currentTime - 1;
      const endTime = currentTime + windowSize;

      return melodyMap.notes.filter((note) => {
        const noteEnd = note.time + note.duration;
        // Nota é visível se está dentro da janela
        return noteEnd >= startTime && note.time <= endTime;
      });
    },
    [melodyMap]
  );

  // Retorna a nota atual (que deveria estar sendo cantada)
  const getCurrentNote = useCallback(
    (currentTime: number): MelodyNote | null => {
      if (!melodyMap || !melodyMap.notes) return null;

      // Encontra a nota que está tocando no momento
      return (
        melodyMap.notes.find((note) => {
          const noteEnd = note.time + note.duration;
          return currentTime >= note.time && currentTime <= noteEnd;
        }) || null
      );
    },
    [melodyMap]
  );

  const isAvailable = melodyMap !== null && (melodyMap.status === 'ready' || melodyMap.status === 'completed') && melodyMap.notes.length > 0;

  return {
    melodyMap,
    isLoading,
    error,
    getVisibleNotes,
    getCurrentNote,
    isAvailable,
    preparing,
    importing,
    retry: () => { setFile(null); setAttempt(n => n + 1); },
    attach: (next: File) => { setFile(next); setAttempt(n => n + 1); },
  };
}
