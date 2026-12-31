import { useEffect, useState, useCallback, useRef } from 'react';
import { Mic, Play, Pause, Square, RotateCcw, Loader2, Send, Minimize2, Move, ListPlus, GripVertical } from 'lucide-react';
import { KaraokeVideo, PerformanceData, QueueItem } from '../types';
import { useYouTubePlayer } from '../hooks/useYouTubePlayer';
import { useMelodyMap } from '../hooks/useMelodyMap';
import { useAudioRecorder } from '../hooks/useAudioRecorder';
import { SongQueueDrawer } from './SongQueueDrawer';
import { SingStarBar } from './SingStarBar';

interface KaraokePlayerProps {
  video: KaraokeVideo;
  onFinish: (data: PerformanceData) => Promise<boolean>;
  onFinishWithoutScore: () => void;
  onBack: () => void;
  isEvaluating: boolean;
  queue: QueueItem[];
  onAddToQueue: (video: KaraokeVideo, singerName: string) => boolean;
  onRemoveFromQueue: (index: number) => void;
  maxQueueSize: number;
}

export function KaraokePlayer({
  video,
  onFinish,
  onFinishWithoutScore,
  onBack,
  isEvaluating,
  queue,
  onAddToQueue,
  onRemoveFromQueue,
  maxQueueSize,
}: KaraokePlayerProps) {
  const [singAlong, setSingAlong] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [autoSubmitted, setAutoSubmitted] = useState(false);
  const submittedRef = useRef(false);
  const completedRef = useRef(false);
  const activeRef = useRef(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showQueueDrawer, setShowQueueDrawer] = useState(false);

  // Estado para barra de pitch arrastável e redimensionável
  const [pitchBarPosition, setPitchBarPosition] = useState({ x: 20, y: 20 });
  const [pitchBarHeight, setPitchBarHeight] = useState(240); // Dobro do tamanho original
  const [isDragging, setIsDragging] = useState(false);
  const { melodyMap, isAvailable, isLoading, preparing, importing, retry, attach, error: mapError } = useMelodyMap(video.code);
  const guideInput = useRef<HTMLInputElement>(null);
  const [customOffset, setMelodyOffset] = useState<number>();
  const melodyOffset = customOffset ?? melodyMap?.sync_offset;
  const dragOffset = useRef({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    isRecording,
    isPaused: recordingPaused,
    isStarting,
    isFinalizing,
    performanceData,
    transcription,
    duration,
    pitchStats,
    currentNote,
    currentFrequency,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    resetRecording,
    error: recordingError,
    warning: recordingWarning,
  } = useAudioRecorder({ language: video.language });

  // Fullscreen handlers
  const exitFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setIsFullscreen(false);
  }, []);

  const submit = useCallback(async (data: PerformanceData | null, completed: boolean) => {
    if (submittedRef.current || !activeRef.current || !data) return;
    if (!data.pitchStats || data.pitchStats.validSamples < 10) {
      setSubmissionError('Não detectamos voz suficiente para avaliar. Verifique o microfone e tente novamente.');
      return;
    }
    submittedRef.current = true;
    setAutoSubmitted(true);
    setSubmissionError(null);
    exitFullscreen();
    try {
      const success = await onFinish({ ...data, melodyOffset, completed });
      if (!success && activeRef.current) {
        submittedRef.current = false;
        setAutoSubmitted(false);
      }
    } catch {
      if (activeRef.current) {
        submittedRef.current = false;
        setAutoSubmitted(false);
        setSubmissionError('Não foi possível enviar a avaliação. Tente novamente.');
      }
    }
  }, [onFinish, melodyOffset, exitFullscreen]);

  const finishWithoutScore = useCallback(() => {
    activeRef.current = false;
    exitFullscreen();
    onFinishWithoutScore();
  }, [exitFullscreen, onFinishWithoutScore]);

  // Único caminho automático: aguarda os dados finais do mesmo ciclo de captura.
  const handleVideoEnded = useCallback(async () => {
    if (!activeRef.current || completedRef.current || submittedRef.current) return;
    completedRef.current = true;
    if (singAlong) return finishWithoutScore();
    exitFullscreen();
    const data = await stopRecording();
    if (!activeRef.current) return;
    if (!data?.pitchStats || data.pitchStats.validSamples < 10) return finishWithoutScore();
    await submit(data, true);
  }, [stopRecording, submit, exitFullscreen, singAlong, finishWithoutScore]);

  const { isApiReady, isReady, isPlaying, currentTime: videoTime, loadVideo, play, pause, seekTo, getPlaybackTime, playerRef } =
    useYouTubePlayer({ onVideoEnded: handleVideoEnded });
  const isPaused = singAlong ? !isPlaying : recordingPaused;
  const elapsed = singAlong ? Math.floor(videoTime) : duration;

  useEffect(() => {
    if (isApiReady) loadVideo(video.id);
  }, [isApiReady, video.id, loadVideo]);

  useEffect(() => () => { activeRef.current = false; }, []);

  const enterFullscreen = async () => {
    if (containerRef.current) {
      try {
        await containerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } catch (err) {
        console.log('Fullscreen não suportado:', err);
      }
    }
  };

  // Listener para detectar saída do fullscreen
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Drag handlers para barra de pitch
  const handleDragStart = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsDragging(true);
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    dragOffset.current = {
      x: clientX - pitchBarPosition.x,
      y: clientY - pitchBarPosition.y,
    };
  };

  const handleDrag = useCallback((e: MouseEvent | TouchEvent) => {
    if (!isDragging) return;
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    setPitchBarPosition({
      x: Math.max(0, clientX - dragOffset.current.x),
      y: Math.max(0, clientY - dragOffset.current.y),
    });
  }, [isDragging]);

  const handleDragEnd = useCallback(() => {
    setIsDragging(false);
  }, []);

  useEffect(() => {
    if (isDragging) {
      window.addEventListener('mousemove', handleDrag);
      window.addEventListener('mouseup', handleDragEnd);
      window.addEventListener('touchmove', handleDrag);
      window.addEventListener('touchend', handleDragEnd);
    }
    return () => {
      window.removeEventListener('mousemove', handleDrag);
      window.removeEventListener('mouseup', handleDragEnd);
      window.removeEventListener('touchmove', handleDrag);
      window.removeEventListener('touchend', handleDragEnd);
    };
  }, [isDragging, handleDrag, handleDragEnd]);

  const handleStart = async (withoutMic: boolean) => {
    setSubmissionError(null);
    if (withoutMic) resetRecording();
    else if (!await startRecording(getPlaybackTime)) return;
    setSingAlong(withoutMic);
    activeRef.current = true;
    completedRef.current = false;
    submittedRef.current = false;
    setHasStarted(true);
    setAutoSubmitted(false);
    play();
    void enterFullscreen();
  };

  const handlePause = () => {
    if (isFinalizing) return;
    if (singAlong) {
      if (isPaused) play();
      else pause();
      return;
    }
    if (isPaused) { resumeRecording(); play(); }
    else { pause(); pauseRecording(); }
  };

  const handleStop = async () => {
    pause();
    if (singAlong) return finishWithoutScore();
    exitFullscreen();
    await stopRecording();
  };

  const handleBack = () => {
    activeRef.current = false;
    pause();
    resetRecording();
    exitFullscreen();
    onBack();
  };

  const handleReset = () => {
    activeRef.current = false;
    completedRef.current = false;
    submittedRef.current = false;
    pause();
    seekTo(0);
    resetRecording();
    setSingAlong(false);
    setHasStarted(false);
    setAutoSubmitted(false);
    setSubmissionError(null);
  };

  const handleManualSubmit = () => {
    if (!isEvaluating && !isFinalizing) void submit(performanceData, completedRef.current);
  };

  const hasDataToSubmit = (performanceData?.pitchStats?.validSamples ?? 0) >= 10;

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const wrapperClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-black flex flex-col'
    : 'max-w-5xl mx-auto space-y-6';

  return (
    <div className={wrapperClass}>
      {/* Header com info do vídeo */}
      {!isFullscreen && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-karaoke-accent font-mono text-sm">#{video.code}</span>
            <h2 className="text-2xl font-bold text-theme">{video.song}</h2>
            <p className="text-theme-muted">{video.artist}</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowQueueDrawer(true)}
              className="btn-secondary text-sm flex items-center gap-2"
              disabled={isEvaluating}
            >
              <ListPlus className="w-4 h-4" />
              Fila ({queue.length}/{maxQueueSize})
            </button>
            <button onClick={handleBack} className="btn-secondary text-sm" disabled={isEvaluating}>
              Voltar
            </button>
          </div>
        </div>
      )}

      {/* Container do Player (suporta fullscreen) */}
      <div
        ref={containerRef}
        className={`relative ${isFullscreen ? 'bg-black flex-1 w-full h-full' : ''}`}
      >
        {/* Player do YouTube */}
        <div
          className={`card p-0 overflow-hidden ${
            isFullscreen ? '!rounded-none !border-0 !bg-black h-full' : ''
          }`}
        >
          <div className={`relative w-full ${isFullscreen ? 'h-full min-h-screen' : 'aspect-video'}`}>
            <div ref={playerRef} className="absolute inset-0 w-full h-full bg-black" />
          </div>

          {/* Overlay para bloquear cliques no YouTube quando não iniciado */}
          {!hasStarted && (
            <div className="absolute inset-0 bg-black/60 flex items-center justify-center cursor-not-allowed">
              <div className="text-center text-white">
                <Mic className="w-16 h-16 mx-auto mb-4 opacity-50" />
                <p className="text-lg">Tudo pronto pra cantar?</p>
              </div>
            </div>
          )}
        </div>

        {/* Barra SingStar Flutuante (apenas em fullscreen e gravando) */}
        {isFullscreen && isRecording && !isPaused && (
          <div
            className="fixed z-50 bg-black/70 backdrop-blur-md rounded-xl p-4 shadow-2xl border border-white/20 select-none"
            style={{
              left: pitchBarPosition.x,
              top: pitchBarPosition.y,
              width: 'min(700px, calc(100vw - 40px))',
              maxWidth: '1000px',
              cursor: isDragging ? 'grabbing' : 'grab',
            }}
          >
            {/* Handle de arrastar */}
            <div
              className="flex items-center gap-2 text-white/70 mb-3 cursor-grab active:cursor-grabbing"
              onMouseDown={handleDragStart}
              onTouchStart={handleDragStart}
            >
              <Move className="w-4 h-4" />
              <span className="text-xs">Mover</span>
              <span className="text-white/40 mx-1">|</span>
              <GripVertical className="w-4 h-4" />
              <span className="text-xs">Redimensionar na borda</span>
              {currentNote && (
                <span className="ml-auto text-lg font-bold text-karaoke-accent">{currentNote}</span>
              )}
            </div>

            {/* Barra SingStar com resize */}
            <SingStarBar
              songCode={video.code}
              melodyMap={isAvailable ? melodyMap : null}
              loading={isLoading}
              currentTime={videoTime}
              userNote={currentNote}
              userFrequency={currentFrequency}
              isRecording={isRecording && !isPaused}
              height={pitchBarHeight}
              onHeightChange={setPitchBarHeight}
              syncOffset={melodyOffset}
              onSyncOffsetChange={setMelodyOffset}
            />
          </div>
        )}

        {/* Controles em Fullscreen */}
        {isFullscreen && (
          <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 to-transparent p-6">
            {recordingError && <p className="text-red-300 bg-black/70 text-center p-2 rounded mb-2">{recordingError}</p>}
            {recordingWarning && <p className="text-yellow-300 bg-black/70 text-center text-xs p-1 rounded mb-2">{recordingWarning}</p>}
            <div className="flex flex-wrap items-center justify-between max-w-4xl mx-auto">
              {/* Timer e status */}
              <div className="flex items-center gap-4">
                {!singAlong && <div className={`w-4 h-4 rounded-full ${isPaused ? 'bg-yellow-500' : 'bg-red-500 animate-pulse'}`} />}
                <span className="text-white font-mono text-2xl">{formatTime(elapsed)}</span>
              </div>

              {/* Controles */}
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setShowQueueDrawer(true)}
                  className="p-3 rounded-full bg-purple-600 hover:bg-purple-700 text-white transition-colors relative"
                  title="Adicionar à fila"
                >
                  <ListPlus className="w-6 h-6" />
                  {queue.length > 0 && (
                    <span className="absolute -top-1 -right-1 w-5 h-5 bg-pink-500 rounded-full text-xs flex items-center justify-center">
                      {queue.length}
                    </span>
                  )}
                </button>
                <button
                  onClick={handlePause}
                  disabled={isFinalizing}
                  aria-label={isPaused ? "Continuar" : "Pausar"}
                  className="p-3 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors"
                >
                  {isPaused ? <Play className="w-6 h-6" /> : <Pause className="w-6 h-6" />}
                </button>
                <button
                  onClick={handleStop}
                  disabled={isFinalizing}
                  aria-label="Finalizar"
                  className="p-3 rounded-full bg-red-600 hover:bg-red-700 text-white transition-colors"
                >
                  <Square className="w-6 h-6" />
                </button>
                <button
                  onClick={exitFullscreen}
                  className="p-3 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors"
                >
                  <Minimize2 className="w-6 h-6" />
                </button>
              </div>

              {/* Info da música */}
              <div className="hidden md:block text-right text-white">
                <p className="font-semibold">{video.song}</p>
                <p className="text-sm text-white/70">{video.artist}</p>
              </div>
            </div>
          </div>
        )}

        {/* Drawer da fila em fullscreen (precisa estar dentro do containerRef) */}
        {isFullscreen && (
          <SongQueueDrawer
            isOpen={showQueueDrawer}
            onClose={() => setShowQueueDrawer(false)}
            queue={queue}
            currentSong={video}
            onAddToQueue={onAddToQueue}
            onRemoveFromQueue={onRemoveFromQueue}
            maxQueueSize={maxQueueSize}
            isFullscreen={true}
          />
        )}
      </div>

      {/* Barra SingStar fora do fullscreen */}
      {!isFullscreen && isRecording && !isPaused && (
        <div className="card py-4 bg-black/70 backdrop-blur-md">
          <SingStarBar
            songCode={video.code}
            melodyMap={isAvailable ? melodyMap : null}
            loading={isLoading}
            currentTime={videoTime}
            userNote={currentNote}
            userFrequency={currentFrequency}
            isRecording={isRecording && !isPaused}
            height={pitchBarHeight}
            onHeightChange={setPitchBarHeight}
            syncOffset={melodyOffset}
            onSyncOffsetChange={setMelodyOffset}
          />
        </div>
      )}

      {/* Controles de Gravação (fora do fullscreen) */}
      {!isFullscreen && (
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              {singAlong && <span className="text-theme-muted">Sem microfone · {formatTime(elapsed)}</span>}
              {isRecording && (
                <div className="flex items-center gap-3">
                  <div className={`w-4 h-4 rounded-full ${isPaused ? 'bg-yellow-500' : 'bg-red-500 animate-pulse'}`} />
                  <span className="text-theme font-mono text-lg">{formatTime(duration)}</span>
                  {!isPaused && (
                    <div className="flex items-end gap-1 h-8 ml-2">
                      {[...Array(5)].map((_, i) => (
                        <div
                          key={i}
                          className="w-1.5 bg-karaoke-accent rounded soundwave-bar"
                          style={{ animationDelay: `${i * 0.1}s` }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!singAlong && !isRecording && hasStarted && !isEvaluating && (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-green-400">
                    <span>Gravação finalizada ({formatTime(duration)})</span>
                  </div>
                  <div className="text-xs text-theme-muted">
                    {transcription.trim() ? `${transcription.split(' ').length} palavras` : ''}
                    {pitchStats && pitchStats.validSamples > 0 && `${transcription.trim() ? ' • ' : ''}${pitchStats.notesDetected.length} notas`}
                    {!transcription.trim() && (!pitchStats || pitchStats.validSamples === 0) && 'Sem voz detectada — verifique o microfone'}
                  </div>
                </div>
              )}

              {isEvaluating && (
                <div className="flex items-center gap-3 text-karaoke-accent">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Avaliando sua performance...</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {!hasStarted ? (
                <>
                  <button
                    onClick={() => handleStart(false)}
                    disabled={!isReady || isEvaluating || isStarting}
                    className="btn-primary flex items-center gap-2 text-lg px-8 py-4"
                  >
                    <Mic className="w-6 h-6" />
                    {isStarting ? "Aguardando microfone..." : "Começar a Cantar"}
                  </button>
                  <button
                    onClick={() => handleStart(true)}
                    disabled={!isReady || isEvaluating || isStarting}
                    className="btn-secondary flex items-center gap-2"
                  >
                    <Play className="w-5 h-5" />Cantar sem microfone
                  </button>
                </>
              ) : (
                <>
                  {isFinalizing ? (
                    <span className="text-theme-muted flex items-center gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Finalizando áudio...</span>
                  ) : isRecording || singAlong ? (
                    <>
                      <button onClick={handlePause} className="btn-secondary flex items-center gap-2">
                        {isPaused ? <><Play className="w-5 h-5" />Continuar</> : <><Pause className="w-5 h-5" />Pausar</>}
                      </button>
                      <button onClick={handleStop} className="btn-primary flex items-center gap-2 bg-red-600 hover:bg-red-700">
                        <Square className="w-5 h-5" />Finalizar
                      </button>
                    </>
                  ) : !isEvaluating && (
                    <>
                      <button onClick={handleReset} className="btn-secondary flex items-center gap-2">
                        <RotateCcw className="w-5 h-5" />Recomeçar
                      </button>
                      <button
                        onClick={handleManualSubmit}
                        disabled={autoSubmitted || !hasDataToSubmit}
                        className="btn-primary flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Send className="w-5 h-5" />
                        {autoSubmitted ? 'Enviado!' : 'Avaliar Agora'}
                      </button>
                      <button onClick={finishWithoutScore} className="btn-secondary">Seguir sem nota</button>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {!hasStarted && (
            <div className="mt-3 text-sm text-theme-muted" role="status">
              {isAvailable ? 'Guia pronta! Com o microfone, você pode acompanhar a melodia.' : isLoading ? (
                importing ? 'Analisando a guia vocal neste dispositivo…' : preparing
                  ? 'Preparando a guia. Já pode cantar!'
                  : 'Verificando a referência da música…'
              ) : (
                <>
                  <p>Rodada livre! Sem guia, vale soltar a voz sem nota.</p>
                  <details open={!!mapError} className="mt-2">
                    <summary className="cursor-pointer">Configurar guia vocal</summary>
                    {mapError && <p className="mt-2">{mapError}</p>}
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <input hidden ref={guideInput} type="file" accept="audio/*" aria-label="Arquivo da guia vocal"
                        onChange={event => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (file) attach(file);
                        }} />
                      <button className="btn-secondary text-sm" onClick={() => guideInput.current?.click()}>Adicionar guia vocal</button>
                      <button className="text-theme underline" onClick={retry}>Verificar novamente</button>
                    </div>
                    <p className="mt-2 text-xs">Use uma gravação autorizada de voz isolada, na versão do vídeo, com introdução e pausas. Só o mapa será salvo para os próximos cantores.</p>
                  </details>
                </>
              )}
            </div>
          )}
          {(recordingError || submissionError) && (
            <div className="bg-red-900/30 border border-red-700 rounded-lg p-4 mt-4">
              <p className="text-red-400">{recordingError || submissionError}</p>
            </div>
          )}
          {recordingWarning && <p className="text-yellow-400 text-sm mt-3">{recordingWarning}</p>}
          {isRecording && !isPaused && <p className="text-theme-muted text-sm mt-3">{currentNote ? `Microfone: nota ${currentNote} detectada` : 'Microfone ativo — aguardando sinal vocal'}</p>}
        </div>
      )}

      {/* Drawer da fila de músicas (fora do fullscreen) */}
      {!isFullscreen && (
        <SongQueueDrawer
          isOpen={showQueueDrawer}
          onClose={() => setShowQueueDrawer(false)}
          queue={queue}
          currentSong={video}
          onAddToQueue={onAddToQueue}
          onRemoveFromQueue={onRemoveFromQueue}
          maxQueueSize={maxQueueSize}
          isFullscreen={false}
        />
      )}
    </div>
  );
}
