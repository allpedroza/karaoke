export interface KaraokeVideo {
  hasMelodyMap?: boolean;
  id: string;
  code: string;
  title: string;
  thumbnail: string;
  artist: string;
  song: string;
  language: 'pt-BR' | 'en' | 'es';
  genre: string;
  duration: string;
}

export interface PitchFrame {
  time: number; // posição do vídeo, em segundos
  frequency: number; // 0 = sem pitch confiável
  rms: number;
}

export interface PitchStats {
  averageFrequency: number;
  pitchStability: number;
  notesDetected: string[];
  pitchAccuracy: number;
  totalSamples: number;
  validSamples: number;
  frames?: PitchFrame[];
}

export interface PerformanceData {
  transcription: string;
  pitchStats: PitchStats | null;
  recordingDuration?: number; // Duração da gravação em segundos
  melodyOffset?: number;
  completed?: boolean;
}

export interface DimensionScore {
  weight: number;
  estimated?: boolean;
  score: number | null;
  detail: string;
}

export interface PerformanceEvaluation {
  overallScore: number | null;
  vocalSeconds: number | null;
  confidence: { index: number; level: 'low' | 'medium' | 'high'; reasons: string[] };
  rankingTicket?: string;
  dimensions: Record<'pitch' | 'rhythm' | 'lyrics' | 'presence' | 'expression', DimensionScore>;
  encouragement: string;
  provisional: boolean;
  feedbackSource?: 'local' | 'claude';
}

export interface RecordingState {
  isRecording: boolean;
  isPaused: boolean;
  duration: number;
  audioBlob: Blob | null;
  transcription: string;
}

export interface AppState {
  currentView: 'home' | 'karaoke' | 'results';
  selectedVideo: KaraokeVideo | null;
  evaluation: PerformanceEvaluation | null;
  isLoading: boolean;
  error: string | null;
}

// Item da fila de músicas (música + cantor)
export interface QueueItem {
  video: KaraokeVideo;
  singerName: string;
}

// Nota da melodia (para barra de pitch estilo SingStar)
export interface MelodyNote {
  time: number;      // Tempo em segundos
  duration: number;  // Duração em segundos
  pitch: number;     // Frequência em Hz
  note: string;      // Nota musical (ex: "C4", "A#3")
  midi: number;      // Número MIDI (0-127)
}

// Mapa de melodia completo
export interface MelodyMap {
  song_code: string;
  song_title: string;
  duration: number;
  notes: MelodyNote[];
  status: 'ready' | 'completed' | 'processing' | 'error';
  sync_offset?: number; // Offset em segundos para sincronizar com vídeo karaokê
}
