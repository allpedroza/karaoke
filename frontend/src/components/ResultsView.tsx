import { useState } from 'react';
import { Star, Music2, FileText, Activity, Mic, Clock, RotateCcw, Home, ChevronDown, ChevronUp, SkipForward } from 'lucide-react';
import { PerformanceEvaluation, KaraokeVideo, QueueItem } from '../types';

interface ResultsViewProps {
  evaluation: PerformanceEvaluation;
  video: KaraokeVideo;
  onTryAgain: () => void;
  onNewSong: () => void;
  queue: QueueItem[];
  onPlayNextFromQueue: () => void;
}

export function ResultsView({ evaluation, video, onTryAgain, onNewSong, queue, onPlayNextFromQueue }: ResultsViewProps) {
  const [showDetails, setShowDetails] = useState(false);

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

  const getScoreLabel = (score: number): string => {
    if (score >= 90) return 'Extraordinário!';
    if (score >= 80) return 'Excelente!';
    if (score >= 70) return 'Muito Bom!';
    if (score >= 60) return 'Bom!';
    if (score >= 50) return 'Regular';
    return 'Continue Praticando';
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="text-center mb-8">
        <p className="text-karaoke-accent font-mono mb-2">#{video.code}</p>
        <h2 className="text-2xl font-bold text-theme mb-2">
          Como foi o seu show
        </h2>
        <p className="text-theme-muted">
          {video.song} - {video.artist}
        </p>
      </div>

      <div className="card text-center py-8">
        {overallScore === null ? (
          <h3 className="text-2xl font-semibold text-theme mb-3">Sem nota geral</h3>
        ) : (
          <div className="score-reveal mb-4">
            <div className="text-7xl font-bold text-karaoke-accent mb-2">{overallScore}</div>
            <div className="text-xl text-theme-muted mb-3">
              {provisional ? 'Nota parcial' : getScoreLabel(overallScore)}
            </div>
            <div className="flex justify-center gap-1" aria-hidden="true">
              {Array.from({ length: 5 }, (_, i) => (
                <Star key={i} className={`w-7 h-7 ${i < Math.round(overallScore / 20) ? 'text-yellow-400 fill-yellow-400' : 'text-gray-500'}`} />
              ))}
            </div>
          </div>
        )}
        <div className="max-w-lg mx-auto">
          <p className="text-theme font-medium">Confiança da avaliação {level} · {confidence.index}/100</p>
          <p className="text-sm text-theme-muted mt-1">O índice mede a qualidade dos dados disponíveis para avaliar o canto.</p>
          {provisional && (
            <div className="mt-4 rounded-xl bg-theme-secondary text-left p-4">
              <p className="font-semibold text-theme">Esta sessão fica fora do ranking.</p>
              <ul className="list-disc pl-4 mt-2 space-y-1 text-sm text-theme-muted">
                {confidence.reasons.map(reason => <li key={reason}>{reason}</li>)}
              </ul>
            </div>
          )}
          <p className="text-theme mt-4">{evaluation.encouragement}</p>
          {evaluation.feedbackSource === 'claude' && <p className="text-xs text-theme-muted mt-1">Incentivo gerado por IA</p>}
        </div>
      </div>

      <div className="card">
        <h3 className="text-theme font-semibold mb-4">{overallScore === null ? 'Diagnóstico da gravação' : 'Composição da nota'}</h3>
        <div className="space-y-4">
          {categories.map(({ key, label, icon: Icon }) => {
            const { score, weight, detail, estimated } = dimensions[key];
            return (
              <div key={key}>
                <div className="flex items-center gap-2 text-theme text-sm">
                  <Icon className="w-4 h-4 text-karaoke-accent" />
                  <span className="font-medium">{label}</span>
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
                {estimated && !showDetails && <p className="text-xs text-theme-muted mt-1">Cobertura estimada pela quantidade de palavras reconhecidas.</p>}
                {showDetails && <p className="text-sm text-theme-muted mt-2">{detail}</p>}
              </div>
            );
          })}
        </div>
        <button
          onClick={() => setShowDetails(!showDetails)}
          aria-expanded={showDetails}
          className="w-full flex items-center justify-center gap-2 mt-5 pt-4 text-sm text-theme-muted hover:text-theme border-t border-theme"
        >
          {showDetails ? <><ChevronUp className="w-5 h-5" />Ocultar detalhes</> : <><ChevronDown className="w-5 h-5" />Ver detalhes da avaliação</>}
        </button>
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
        <div className="flex justify-center gap-4">
          <button onClick={onTryAgain} className="btn-secondary flex items-center gap-2">
            <RotateCcw className="w-5 h-5" />
            Tentar Novamente
          </button>
          <button onClick={onNewSong} className="btn-primary flex items-center gap-2">
            <Home className="w-5 h-5" />
            {queue.length > 0 ? 'Escolher Outra' : 'Escolher Outra Música'}
          </button>
        </div>
      </div>
    </div>
  );
}
