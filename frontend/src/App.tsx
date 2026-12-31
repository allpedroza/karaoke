import { useState, useEffect } from 'react';
import { prefetchGuide } from './services/guide';
import { Header } from './components/Header';
import { VideoSearch } from './components/VideoSearch';
import { KaraokePlayer } from './components/KaraokePlayer';
import { ResultsView } from './components/ResultsView';
import { PlayerNameModal } from './components/PlayerNameModal';
import { AddSongModal, NewSongData } from './components/AddSongModal';
import { ImportSongsModal, ParsedSong } from './components/ImportSongsModal';
import { RankingsPanel } from './components/RankingsPanel';
import { TopSongsPanel } from './components/TopSongsPanel';
import { TopSingersPanel } from './components/TopSingersPanel';
import { KaraokeVideo, AppState, PerformanceData, QueueItem } from './types';
import { evaluatePerformance, recordSession, addNewSong, getNextSongCode, importSongs } from './services/api';
import { startDrumRollLoop, playScoreSound, stopAllSounds } from './services/soundEffects';

function App() {
  const [state, setState] = useState<AppState>({
    currentView: 'home',
    selectedVideo: null,
    evaluation: null,
    isLoading: false,
    error: null,
  });
  const [showNameModal, setShowNameModal] = useState(false);
  const [pendingVideo, setPendingVideo] = useState<KaraokeVideo | null>(null);
  const [playerName, setPlayerName] = useState('');
  const [songQueue, setSongQueue] = useState<QueueItem[]>([]);
  const [showAddSongModal, setShowAddSongModal] = useState(false);
  const [showImportSongsModal, setShowImportSongsModal] = useState(false);
  const [nextSongCode, setNextSongCode] = useState('0231');

  const MAX_QUEUE_SIZE = 5;

  // Buscar próximo código ao montar o componente
  useEffect(() => {
    getNextSongCode()
      .then(code => setNextSongCode(code))
      .catch(err => console.error('Erro ao buscar próximo código:', err));
  }, []);

  // Quando seleciona um vídeo, mostra o modal de nome primeiro
  const handleVideoSelect = (video: KaraokeVideo) => {
    prefetchGuide(video.code);
    setPendingVideo(video);
    setShowNameModal(true);
  };

  // Quando confirma o nome, vai para o karaokê
  const handleNameConfirm = (name: string) => {
    if (!pendingVideo) return;

    setPlayerName(name);
    setShowNameModal(false);
    setState(prev => ({
      ...prev,
      currentView: 'karaoke',
      selectedVideo: pendingVideo,
      evaluation: null,
      error: null,
    }));
    setPendingVideo(null);
  };

  // Quando cancela o modal de nome
  const handleNameCancel = () => {
    setShowNameModal(false);
    setPendingVideo(null);
  };

  // Adicionar música à fila (máximo 5) - agora com nome do cantor
  const handleAddToQueue = (video: KaraokeVideo, singerName: string) => {
    if (songQueue.length >= MAX_QUEUE_SIZE) {
      setState(prev => ({ ...prev, error: 'Fila cheia! Máximo de 5 músicas.' }));
      return false;
    }
    // Evitar mesma música para o mesmo cantor
    if (songQueue.some(item => item.video.code === video.code && item.singerName === singerName)) {
      setState(prev => ({ ...prev, error: 'Esta música já está na fila para este cantor!' }));
      return false;
    }
    prefetchGuide(video.code);
    setSongQueue(prev => [...prev, { video, singerName }]);
    return true;
  };

  // Remover música da fila por índice
  const handleRemoveFromQueue = (index: number) => {
    setSongQueue(prev => prev.filter((_, i) => i !== index));
  };

  // Tocar próxima música da fila
  const handlePlayNextFromQueue = () => {
    if (songQueue.length === 0) {
      handleGoHome();
      return;
    }
    const nextItem = songQueue[0];
    setSongQueue(prev => prev.slice(1));
    setPlayerName(nextItem.singerName); // Define o nome do cantor da fila
    setState(prev => ({
      ...prev,
      currentView: 'karaoke',
      selectedVideo: nextItem.video,
      evaluation: null,
      error: null,
    }));
  };

  const handleFinishSinging = async (data: PerformanceData): Promise<boolean> => {
    if (!state.selectedVideo) return false;

    setState(prev => ({ ...prev, isLoading: true, error: null }));

    // Tocar rufar de tambores em loop enquanto avalia (para quando stopAllSounds é chamado)
    startDrumRollLoop().catch(() => {});

    try {
      // Usar o código da música e dados de pitch para avaliação
      const evaluation = await evaluatePerformance(
        data.transcription,
        state.selectedVideo.code,
        data.pitchStats,
        data.recordingDuration,
        data.melodyOffset,
        data.completed
      );

      // Parar drum roll e tocar som baseado na nota
      stopAllSounds();

      setState(prev => ({
        ...prev,
        currentView: 'results',
        evaluation,
        isLoading: false,
      }));

      const { overallScore, rankingTicket } = evaluation;
      if (playerName && overallScore !== null && !evaluation.provisional && rankingTicket) {
        recordSession(playerName, state.selectedVideo.code, rankingTicket)
          .catch(() => setState(prev => prev.evaluation === evaluation
            ? { ...prev, error: 'Não foi possível registrar a nota no ranking.' } : prev));
      }
      if (overallScore !== null) {
        setTimeout(() => { playScoreSound(overallScore).catch(() => {}); }, 500);
      }
      return true;
    } catch (error) {
      console.error('Error evaluating performance:', error);
      stopAllSounds();
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erro ao avaliar performance',
        isLoading: false,
      }));
      return false;
    }
  };

  const handleTryAgain = () => {
    setState(prev => ({
      ...prev,
      currentView: 'karaoke',
      evaluation: null,
      error: null,
    }));
  };

  const handleGoHome = () => {
    setState({
      currentView: 'home',
      selectedVideo: null,
      evaluation: null,
      isLoading: false,
      error: null,
    });
  };

  // Abrir modal de adicionar música
  const handleOpenAddSongModal = () => {
    setShowAddSongModal(true);
  };

  // Quando confirma a adição de música
  const handleAddSongConfirm = async (songData: NewSongData) => {
    setState(prev => ({ ...prev, isLoading: true, error: null }));

    try {
      await addNewSong(songData);
      setShowAddSongModal(false);

      // Atualizar próximo código
      const newCode = await getNextSongCode();
      setNextSongCode(newCode);

      // Mostrar mensagem de sucesso
      setState(prev => ({
        ...prev,
        isLoading: false,
        error: null
      }));

      // Recarregar a página para atualizar o catálogo
      window.location.reload();
    } catch (error) {
      console.error('Erro ao adicionar música:', error);
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erro ao adicionar música',
        isLoading: false,
      }));
    }
  };

  // Quando cancela o modal de adicionar música
  const handleAddSongCancel = () => {
    setShowAddSongModal(false);
  };

  // Abrir modal de importar músicas
  const handleOpenImportSongsModal = () => {
    setShowImportSongsModal(true);
  };

  // Quando confirma a importação de músicas
  const handleImportSongsConfirm = async (songs: ParsedSong[]) => {
    setState(prev => ({ ...prev, isLoading: true, error: null }));

    try {
      const result = await importSongs(songs);
      setShowImportSongsModal(false);

      // Mostrar resultado
      const message = `Importação concluída! ${result.success} músicas adicionadas${
        result.failed > 0 ? `, ${result.failed} falharam` : ''
      }`;

      // Atualizar próximo código
      const newCode = await getNextSongCode();
      setNextSongCode(newCode);

      setState(prev => ({
        ...prev,
        isLoading: false,
        error: null,
      }));

      // Mostrar mensagem de sucesso
      alert(message);

      // Recarregar a página para atualizar o catálogo
      window.location.reload();
    } catch (error) {
      console.error('Erro ao importar músicas:', error);
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erro ao importar músicas',
        isLoading: false,
      }));
    }
  };

  // Quando cancela o modal de importar músicas
  const handleImportSongsCancel = () => {
    setShowImportSongsModal(false);
  };

  return (
    <div className="min-h-screen bg-theme transition-colors duration-300">
      <Header onHomeClick={handleGoHome} onAddSong={handleOpenAddSongModal} onImportSongs={handleOpenImportSongsModal} />

      <main className="container mx-auto px-4 py-8">
        {/* Error Banner */}
        {state.error && (
          <div className="max-w-4xl mx-auto mb-6 bg-red-900/30 border border-red-700 rounded-lg p-4">
            <p className="text-red-400">{state.error}</p>
            <button
              onClick={() => setState(prev => ({ ...prev, error: null }))}
              className="text-sm text-red-300 underline mt-2"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Home View */}
        {state.currentView === 'home' && (
          <div className="space-y-8">
            <div className="text-center max-w-2xl mx-auto">
              <img src="/cantai_logo.png" alt="CantAI" className="h-48 md:h-56 mx-auto mb-6" />
              <p className="text-theme-muted text-lg">
                Escolha uma música do catálogo, cante junto com o vídeo e receba uma avaliação
                personalizada da sua performance usando inteligência artificial.
              </p>
              <div className="flex justify-center gap-6 mt-6 text-sm text-theme-muted">
                <span className="flex items-center gap-2">🎵 <strong className="text-theme">Tom</strong></span>
                <span className="flex items-center gap-2">📝 <strong className="text-theme">Letra</strong></span>
                <span className="flex items-center gap-2">🔥 <strong className="text-theme">Energia</strong></span>
              </div>
            </div>

            {/* Layout com catálogo e rankings */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Catálogo de músicas (2/3) */}
              <div className="lg:col-span-2">
                <VideoSearch onVideoSelect={handleVideoSelect} />
              </div>

              {/* Rankings (1/3) */}
              <div className="lg:col-span-1">
                <div className="flex flex-col gap-6">
                  <TopSongsPanel />
                  <RankingsPanel />
                  <TopSingersPanel />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Karaoke View */}
        {state.currentView === 'karaoke' && state.selectedVideo && (
          <KaraokePlayer
            key={state.selectedVideo.code}
            video={state.selectedVideo}
            onFinish={handleFinishSinging}
            onBack={handleGoHome}
            isEvaluating={state.isLoading}
            queue={songQueue}
            onAddToQueue={handleAddToQueue}
            onRemoveFromQueue={handleRemoveFromQueue}
            maxQueueSize={MAX_QUEUE_SIZE}
          />
        )}

        {/* Results View */}
        {state.currentView === 'results' && state.evaluation && state.selectedVideo && (
          <ResultsView
            evaluation={state.evaluation}
            video={state.selectedVideo}
            onTryAgain={handleTryAgain}
            onNewSong={handleGoHome}
            queue={songQueue}
            onPlayNextFromQueue={handlePlayNextFromQueue}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-theme py-6 mt-12 transition-colors duration-300">
        <div className="container mx-auto px-4 text-center text-theme-secondary text-sm">
          <p>CantAI - Karaokê com avaliação por IA generativa</p>
          <p className="mt-1">Powered by Claude AI</p>
        </div>
      </footer>

      {/* Modal de nome do jogador */}
      {pendingVideo && (
        <PlayerNameModal
          isOpen={showNameModal}
          video={pendingVideo}
          onConfirm={handleNameConfirm}
          onCancel={handleNameCancel}
        />
      )}

      {/* Modal de adicionar música */}
      <AddSongModal
        isOpen={showAddSongModal}
        nextCode={nextSongCode}
        onConfirm={handleAddSongConfirm}
        onCancel={handleAddSongCancel}
      />

      {/* Modal de importar músicas */}
      <ImportSongsModal
        isOpen={showImportSongsModal}
        onConfirm={handleImportSongsConfirm}
        onCancel={handleImportSongsCancel}
      />
    </div>
  );
}

export default App;
