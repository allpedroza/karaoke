import { useState, useRef, useCallback, useEffect } from 'react';
import { PerformanceData } from '../types';
import { usePitchDetection } from './usePitchDetection';

interface SpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type SpeechConstructor = new () => SpeechRecognitionInstance;

interface Session {
  phase: 'starting' | 'recording' | 'paused' | 'stopping';
  stream?: MediaStream;
  context?: AudioContext;
  recorder?: MediaRecorder;
  recognition?: SpeechRecognitionInstance;
  recognitionRunning: boolean;
  recognitionDisabled: boolean;
  finalTranscript: string;
  elapsed: number;
  runningSince: number | null;
  timer?: number;
  chunks: Blob[];
  recorderDone?: Promise<Blob>;
  speechDone?: () => void;
  result?: Promise<PerformanceData | null>;
}

function microphoneError(error: unknown) {
  if (!window.isSecureContext) return 'O microfone exige HTTPS ou localhost. Acesse o karaokê por uma conexão segura.';
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Permissão do microfone negada. Autorize o acesso no navegador e tente novamente.';
  if (name === 'NotFoundError') return 'Nenhum microfone encontrado. Conecte um microfone e tente novamente.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'O microfone está indisponível ou em uso por outro aplicativo.';
  return 'Não foi possível iniciar a captura de áudio. Verifique o microfone e as permissões.';
}

function waitAtMost<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise(resolve => {
    const timeout = window.setTimeout(() => resolve(fallback), ms);
    promise.then(value => {
      window.clearTimeout(timeout);
      resolve(value);
    }, () => {
      window.clearTimeout(timeout);
      resolve(fallback);
    });
  });
}

function elapsed(session: Session) {
  return session.elapsed + (session.runningSince === null ? 0 : performance.now() - session.runningSince);
}

export function useAudioRecorder({ language = 'pt-BR' }: { language?: 'pt-BR' | 'en' | 'es' } = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [transcription, setTranscription] = useState('');
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [performanceData, setPerformanceData] = useState<PerformanceData | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const { currentPitch, pitchStats, startAnalysis, stopAnalysis, pauseAnalysis, resumeAnalysis, resetAnalysis } = usePitchDetection();

  const dispose = useCallback(() => {
    const session = sessionRef.current;
    sessionRef.current = null; // Ignore late browser events and pending permission requests.
    if (!session) return;
    if (session.timer !== undefined) window.clearInterval(session.timer);
    if (session.recognition) {
      session.recognition.onend = session.recognition.onresult = session.recognition.onerror = null;
      try { session.recognition.abort(); } catch { /* inactive */ }
    }
    if (session.recorder && session.recorder.state !== 'inactive') {
      try { session.recorder.stop(); } catch { /* already closed */ }
    }
    session.stream?.getTracks().forEach(track => track.stop());
    if (session.context && session.context.state !== 'closed') void session.context.close().catch(() => {});
  }, []);

  const resetRecording = useCallback(() => {
    dispose();
    resetAnalysis();
    setIsRecording(false);
    setIsPaused(false);
    setIsStarting(false);
    setIsFinalizing(false);
    setAudioBlob(null);
    setTranscription('');
    setDuration(0);
    setError(null);
    setWarning(null);
    setPerformanceData(null);
  }, [dispose, resetAnalysis]);

  useEffect(() => dispose, [dispose]);

  const startRecording = useCallback(async (getVideoTime: () => number | null): Promise<boolean> => {
    if (sessionRef.current) return false;
    resetRecording();
    const session: Session = {
      phase: 'starting', chunks: [], finalTranscript: '', elapsed: 0, runningSince: null,
      recognitionRunning: false, recognitionDisabled: false,
    };
    sessionRef.current = session;
    setIsStarting(true);
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Capture unavailable');
      // Criado e ativado durante o gesto do usuário, antes da solicitação de permissão.
      const AudioContextClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) throw new Error('Web Audio unavailable');
      const context = new AudioContextClass();
      session.context = context;
      const resumed = context.resume();
      void resumed.catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, autoGainControl: false, noiseSuppression: false },
      });
      if (sessionRef.current !== session) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      session.stream = stream;
      if (!await waitAtMost(resumed.then(() => true), 3000, false) || context.state !== 'running') throw new Error('AudioContext suspended');
      if (sessionRef.current !== session) return false;

      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']
        .find(type => MediaRecorder.isTypeSupported?.(type));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      session.recorder = recorder;
      session.recorderDone = new Promise(resolve => {
        recorder.ondataavailable = event => { if (event.data.size) session.chunks.push(event.data); };
        recorder.onstop = () => resolve(new Blob(session.chunks, { type: recorder.mimeType || session.chunks[0]?.type || '' }));
      });
      recorder.onerror = () => {
        if (sessionRef.current === session) {
          setError('A captura de áudio foi interrompida. Finalize ou recomece a gravação.');
        }
      };
      stream.getAudioTracks().forEach(track => {
        track.addEventListener('ended', () => {
          if (sessionRef.current === session && session.phase !== 'stopping') {
            setError('O microfone foi desconectado durante a gravação. Recomece para uma avaliação completa.');
          }
        });
      });

      startAnalysis(stream, context, getVideoTime);
      recorder.start(250);
      session.phase = 'recording';
      session.runningSince = performance.now();
      session.timer = window.setInterval(() => setDuration(Math.floor(elapsed(session) / 1000)), 250);
      setIsRecording(true);

      // Reconhecimento de fala é opcional e independente da medição acústica.
      const speechWindow = window as Window & { SpeechRecognition?: SpeechConstructor; webkitSpeechRecognition?: SpeechConstructor };
      const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
      if (Recognition) {
        try {
          const recognition = new Recognition();
          session.recognition = recognition;
          recognition.continuous = true;
          recognition.interimResults = false;
          recognition.lang = language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR';
          recognition.onresult = event => {
            if (sessionRef.current !== session || session.phase === 'paused') return;
            for (let i = event.resultIndex; i < event.results.length; i++) {
              if (event.results[i].isFinal) session.finalTranscript += event.results[i][0].transcript + ' ';
            }
            setTranscription(session.finalTranscript.trim());
          };
          const startSpeech = () => {
            if (sessionRef.current !== session || session.phase !== 'recording' || session.recognitionDisabled || session.recognitionRunning) return;
            try { recognition.start(); session.recognitionRunning = true; }
            catch { session.recognitionDisabled = true; setWarning('Transcrição indisponível; a análise de áudio continua.'); }
          };
          recognition.onerror = event => {
            if (sessionRef.current !== session || session.phase !== 'recording') return;
            if (event.error !== 'no-speech' && event.error !== 'aborted') {
              session.recognitionDisabled = true;
              setWarning('Transcrição indisponível; a análise de áudio continua.');
            }
          };
          recognition.onend = () => {
            session.recognitionRunning = false;
            session.speechDone?.();
            if (sessionRef.current === session && session.phase === 'recording' && !session.recognitionDisabled) {
              window.setTimeout(startSpeech, 300);
            }
          };
          startSpeech();
        } catch { setWarning('Transcrição indisponível; a análise de áudio continua.'); }
      } else setWarning('Este navegador não oferece transcrição de voz. A análise de áudio continua.');
      return true;
    } catch (err) {
      if (sessionRef.current === session) {
        dispose();
        resetAnalysis();
        setIsRecording(false);
        setError(microphoneError(err));
      }
      return false;
    } finally {
      if (!sessionRef.current || sessionRef.current === session) setIsStarting(false);
    }
  }, [language, resetRecording, dispose, resetAnalysis, startAnalysis]);

  const stopRecording = useCallback((): Promise<PerformanceData | null> => {
    const session = sessionRef.current;
    if (!session || session.phase === 'starting') return Promise.resolve(null);
    if (session.result) return session.result;
    session.phase = 'stopping'; // Block speech restarts synchronously.
    session.elapsed = elapsed(session);
    session.runningSince = null;
    if (session.timer !== undefined) window.clearInterval(session.timer);
    setDuration(Math.floor(session.elapsed / 1000));
    setIsFinalizing(true);
    const stats = stopAnalysis();
    const speechDone = new Promise<void>(resolve => {
      session.speechDone = resolve;
      if (session.recognitionRunning) {
        try { session.recognition?.stop(); } catch { resolve(); }
      } else resolve();
    });
    if (session.recorder?.state !== 'inactive') {
      try { session.recorder?.stop(); } catch { /* timeout handles failure */ }
    }
    session.result = (async () => {
      const [blob] = await Promise.all([
        waitAtMost(session.recorderDone || Promise.resolve(null), 2500, null),
        waitAtMost(speechDone, 1800, undefined),
      ]);
      if (sessionRef.current !== session) return null;
      const data: PerformanceData = {
        transcription: session.finalTranscript.trim(),
        pitchStats: stats,
        recordingDuration: session.elapsed / 1000,
      };
      dispose();
      setIsRecording(false);
      setIsPaused(false);
      setIsFinalizing(false);
      setAudioBlob(blob);
      setTranscription(data.transcription);
      if (!blob?.size) setWarning('O arquivo de áudio não foi finalizado. A avaliação usa apenas os dados de microfone efetivamente medidos.');
      setPerformanceData(data);
      return data;
    })();
    return session.result;
  }, [dispose, stopAnalysis]);

  const pauseRecording = useCallback(() => {
    const session = sessionRef.current;
    if (!session || session.phase !== 'recording') return;
    session.phase = 'paused';
    session.elapsed = elapsed(session);
    session.runningSince = null;
    if (session.recorder?.state === 'recording') session.recorder.pause();
    pauseAnalysis();
    try { session.recognition?.abort(); } catch { /* inactive */ }
    setIsPaused(true);
  }, [pauseAnalysis]);

  const resumeRecording = useCallback(() => {
    const session = sessionRef.current;
    if (!session || session.phase !== 'paused') return;
    session.phase = 'recording';
    session.runningSince = performance.now();
    if (session.recorder?.state === 'paused') session.recorder.resume();
    resumeAnalysis();
    if (session.recognition && !session.recognitionRunning && !session.recognitionDisabled) {
      try { session.recognition.start(); session.recognitionRunning = true; } catch { /* onend or unavailable */ }
    }
    setIsPaused(false);
  }, [resumeAnalysis]);

  return {
    isRecording, isPaused, isStarting, isFinalizing, audioBlob, transcription, duration, pitchStats,
    performanceData, currentNote: currentPitch?.note || null, currentFrequency: currentPitch?.frequency || null,
    startRecording, stopRecording, pauseRecording, resumeRecording, resetRecording, error, warning,
  };
}
