import { useEffect } from 'react';
import { Music2, FileText, Activity, Mic, Clock, RotateCcw, Home, SkipForward } from 'lucide-react';
import { PerformanceEvaluation, KaraokeVideo, QueueItem } from '../types';
import { playApplause, stopAllSounds } from '../services/soundEffects';

interface ResultsViewProps {
  evaluation: PerformanceEvaluation | null;
  playerName: string;
  video: KaraokeVideo;
  onTryAgain: () => void;
  onNewSong: () => void;
  queue: QueueItem[];
  onPlayNextFromQueue: () => void;
}

export function ResultsView({ evaluation, playerName, video, onTryAgain, onNewSong, queue, onPlayNextFromQueue }: ResultsViewProps) {
  const score = evaluation?.overallScore ?? null;
  const seconds = evaluation?.vocalSeconds;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void playApplause(score !== null && score >= 80 ? 'high' : 'medium', 2200).catch(() => {});
    }, 250);
    return () => { clearTimeout(timer); stopAllSounds(); };
  }, [score]);

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="card text-center py-8">
        <p className="text-sm text-theme-muted">{video.song} · {video.artist}</p>
        <h2 className="text-3xl font-bold text-theme mt-3 break-words">
          Palmas {playerName ? 'para ' + playerName : 'pra galera'}!
        </h2>
        {score !== null && (
          <div className="score-reveal mt-5">
            <span className="text-6xl font-bold text-karaoke-accent">{score}</span>
            <span className="text-xl text-theme-muted"> / 100</span>
            <p className="text-sm text-theme-muted">{evaluation?.provisional ? 'Nota parcial' : 'Nota da rodada'}</p>
          </div>
        )}
        {seconds != null && (
          <p className="text-theme font-medium mt-4">
            🎤 {seconds >= 60 ? Math.floor(seconds / 60) + ' min ' : ''}{seconds % 60 || seconds < 60 ? (seconds % 60) + ' s' : ''} de voz detectada
          </p>
        )}
        <p className="text-lg text-theme mt-4">{evaluation?.encouragement || 'Quem vai puxar o próximo refrão?'}</p>
        {evaluation?.feedbackSource === 'claude' && <p className="text-xs text-theme-muted mt-1">Incentivo gerado por IA</p>}
      </div>

      {/* Botões de Ação */}
      <div className="flex flex-col items-center gap-4">
        {/* Próxima da Fila (se houver) */}
        {queue.length > 0 && (
          <div className="w-full max-w-md">
            <button
              onClick={onPlayNextFromQueue}
              className="w-full btn-primary flex flex-col items-center justify-center gap-1 text-lg py-4 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500"
            >
              <div className="flex items-center gap-2">
                <SkipForward className="w-5 h-5" />
                <span>Próxima: {queue[0].video.title}</span>
              </div>
              <span className="text-sm text-pink-200">🎤 {queue[0].singerName}</span>
            </button>
            {queue.length > 1 && (
              <p className="text-center text-sm text-theme-muted mt-2">
                +{queue.length - 1} música{queue.length > 2 ? 's' : ''} na fila
              </p>
            )}
          </div>
        )}

        {/* Botões padrão */}
        <div className="flex flex-wrap justify-center gap-4">
          <button onClick={onTryAgain} className="btn-secondary flex items-center gap-2">
            <RotateCcw className="w-5 h-5" />
            Pedir bis
          </button>
          <button onClick={onNewSong} className="btn-primary flex items-center gap-2">
            <Home className="w-5 h-5" />
            {queue.length > 0 ? 'Escolher Outra' : 'Escolher Outra Música'}
          </button>
        </div>
      </div>
      {evaluation && <EvaluationDetails evaluation={evaluation} />}
    </div>
  );
}

function EvaluationDetails({ evaluation }: { evaluation: PerformanceEvaluation }) {
  const { overallScore, confidence, dimensions, provisional } = evaluation;
  const categories = [
    { key: 'pitch', label: 'Afinação', icon: Music2 },
    { key: 'rhythm', label: 'Ritmo', icon: Clock },
    { key: 'lyrics', label: 'Letra', icon: FileText },
    { key: 'presence', label: 'Presença vocal', icon: Mic },
    { key: 'expression', label: 'Expressividade', icon: Activity },
  ] as const;
  const availableWeight = Object.values(dimensions).reduce((sum, d) => sum + (d.score === null ? 0 : d.weight), 0);
  const level = { low: 'baixa', medium: 'média', high: 'alta' }[confidence.level];

  return (
    <details className="card">
      <summary className="cursor-pointer text-sm text-theme-muted">Ver detalhes da avaliação</summary>
      <div className="mt-5">
        <p className="text-theme font-medium">Confiança da avaliação {level} · {confidence.index}/100</p>
        <p className="text-sm text-theme-muted mt-1">O índice indica se havia dados suficientes para avaliar o canto.</p>
        {provisional && (
          <div className="my-4 rounded-xl bg-theme-secondary p-4">
            <p className="text-theme">{overallScore === null ? 'Rodada livre, sem nota ou ranking.' : 'Nota parcial, sem ranking.'}</p>
            <ul className="list-disc pl-4 mt-2 space-y-1 text-sm text-theme-muted">
              {confidence.reasons.map(reason => <li key={reason}>{reason}</li>)}
            </ul>
          </div>
        )}
        <h3 className="text-theme font-semibold my-4">{overallScore === null ? 'O que o microfone captou' : 'Composição da nota'}</h3>
        <div className="space-y-4">
          {categories.map(({ key, label, icon: Icon }) => {
            const { score, weight, detail, estimated } = dimensions[key];
            return (
              <div key={key}>
                <div className="flex items-center gap-2 text-theme text-sm">
                  <Icon className="w-4 h-4 text-karaoke-accent" />
                  <span className="font-medium">{label}{estimated ? ' (estimativa)' : ''}</span>
                  {overallScore !== null && score !== null && (
                    <span className="text-xs text-theme-muted">{Number((weight * 100 / availableWeight).toFixed(2)).toLocaleString('pt-BR')}%</span>
                  )}
                  <span className="ml-auto font-semibold tabular-nums">{score === null ? 'Indisponível' : overallScore === null ? `${score}%` : `${score}/100`}</span>
                </div>
                {score !== null && (
                  <div className="h-2 mt-2 rounded-full bg-gray-500/20 overflow-hidden">
                    <div className="h-full bg-karaoke-accent" style={{ width: `${score}%` }} />
                  </div>
                )}
                <p className="text-sm text-theme-muted mt-2">{detail}</p>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
