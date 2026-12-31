import { frequencyToNote } from '../utils/pitch';
import { PerformanceEvaluation, KaraokeVideo, PitchStats, MelodyMap } from '../types';

const API_BASE = '/api';

export async function evaluatePerformance(
  transcription: string,
  songCode: string,
  pitchStats: PitchStats | null,
  recordingDuration?: number,
  melodyOffset?: number,
  completed?: boolean
): Promise<PerformanceEvaluation> {
  const response = await fetch(`${API_BASE}/evaluate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      transcription,
      songCode,
      pitchStats,
      recordingDuration,
      melodyOffset,
      completed,
    }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Erro ao avaliar performance');
  }

  return response.json();
}

export async function getCatalog(): Promise<KaraokeVideo[]> {
  const response = await fetch(`${API_BASE}/videos/catalog`);

  if (!response.ok) {
    throw new Error('Erro ao buscar catálogo');
  }

  return response.json();
}

export async function searchVideos(query: string): Promise<KaraokeVideo[]> {
  const response = await fetch(`${API_BASE}/videos/search?q=${encodeURIComponent(query)}`);

  if (!response.ok) {
    throw new Error('Erro ao buscar vídeos');
  }

  return response.json();
}

export async function getPopularVideos(): Promise<KaraokeVideo[]> {
  const response = await fetch(`${API_BASE}/videos/popular`);

  if (!response.ok) {
    throw new Error('Erro ao buscar vídeos populares');
  }

  return response.json();
}

// ============================================
// RANKINGS E SESSÕES
// ============================================

export interface RankingEntry {
  player_name: string;
  song_title: string;
  artist: string;
  score: number;
  created_at: string;
}

export interface TopSong {
  song_code: string;
  song_title: string;
  artist: string;
  play_count: number;
  avg_score: number;
}

export interface TopSinger {
  player_name: string;
  sessions_count: number;
  avg_score: number;
  last_song_title: string;
  last_artist: string;
  last_played: string;
}

export interface SessionRecord {
  id: number;
  player_name: string;
  song_code: string;
  song_title: string;
  artist: string;
  score: number;
  created_at: string;
}

// Registrar uma sessão
export async function recordSession(
  playerName: string,
  songCode: string,
  rankingTicket: string
): Promise<SessionRecord> {
  const response = await fetch(`${API_BASE}/rankings/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerName, songCode, rankingTicket }),
  });

  if (!response.ok) {
    throw new Error('Erro ao registrar sessão');
  }

  return response.json();
}

// Ranking do dia
export async function getDailyRanking(): Promise<RankingEntry[]> {
  const response = await fetch(`${API_BASE}/rankings/daily`);
  if (!response.ok) throw new Error('Erro ao buscar ranking diário');
  return response.json();
}

// Ranking geral
export async function getOverallRanking(): Promise<RankingEntry[]> {
  const response = await fetch(`${API_BASE}/rankings/overall`);
  if (!response.ok) throw new Error('Erro ao buscar ranking geral');
  return response.json();
}

// Top músicas do mês
export async function getTopSongs(): Promise<TopSong[]> {
  const response = await fetch(`${API_BASE}/rankings/top-songs`);
  if (!response.ok) throw new Error('Erro ao buscar top músicas');
  return response.json();
}

// Top cantores por número de sessões
export async function getTopSingers(): Promise<TopSinger[]> {
  const response = await fetch(`${API_BASE}/rankings/top-singers`);
  if (!response.ok) throw new Error('Erro ao buscar top cantores');
  return response.json();
}

// ============================================
// MELODY MAPS (Pitch Bar)
// ============================================

// Buscar melody map de uma música
export async function getMelodyMap(songCode: string): Promise<MelodyMap | null> {
  const response = await fetch(`${API_BASE}/melody/${songCode}`);

  if (response.status === 404) {
    return null; // Melody map ainda não existe
  }

  if (!response.ok) {
    throw new Error('Erro ao buscar melody map');
  }

  // O formato armazenado usa início/fim. A barra usa início/duração.
  type StoredNote = { start: number; end: number; frequency: number; note: string; confidence: number };
  const map: Omit<MelodyMap, 'notes'> & { notes: StoredNote[] } = await response.json();
  const notes = map.notes.filter(n => n && Number.isFinite(n.start) && Number.isFinite(n.end)
    && n.end > n.start && Number.isFinite(n.frequency) && n.frequency > 0
    && Number.isFinite(n.confidence) && n.confidence >= 0.5 && n.confidence <= 1).map(n => ({
      time: n.start, duration: n.end - n.start, pitch: n.frequency, note: n.note || frequencyToNote(n.frequency).note,
      midi: Math.round(69 + 12 * Math.log2(n.frequency / 440)),
    }));
  return { ...map, notes };
}

// Salvar offset de sincronização de um melody map
export async function saveMelodySyncOffset(songCode: string, syncOffset: number): Promise<boolean> {
  const response = await fetch(`${API_BASE}/melody/${songCode}/sync-offset`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ syncOffset }),
  });

  if (!response.ok) {
    throw new Error('Erro ao salvar sync offset');
  }

  return true;
}

// ============================================
// QUEUE (Fila de Músicas)
// ============================================

export interface QueueItemAPI {
  id: string;
  songCode: string;
  songTitle: string;
  artist: string;
  thumbnail: string;
  singerName: string;
  addedAt: string;
}

export interface QueueResponse {
  queue: QueueItemAPI[];
  count: number;
  maxSize: number;
}

export interface AddToQueueResponse {
  item: QueueItemAPI;
  position: number;
  message: string;
}

// Buscar fila atual
export async function getQueue(): Promise<QueueResponse> {
  const response = await fetch(`${API_BASE}/queue`);
  if (!response.ok) throw new Error('Erro ao buscar fila');
  return response.json();
}

// Adicionar música à fila
export async function addToQueue(songCode: string, singerName: string): Promise<AddToQueueResponse> {
  const response = await fetch(`${API_BASE}/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ songCode, singerName }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Erro ao adicionar à fila');
  }

  return response.json();
}

// Remover música da fila
export async function removeFromQueue(id: string): Promise<void> {
  const response = await fetch(`${API_BASE}/queue/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) throw new Error('Erro ao remover da fila');
}

// Pegar próxima música da fila
export async function getNextFromQueue(): Promise<{ item: QueueItemAPI; remainingCount: number } | null> {
  const response = await fetch(`${API_BASE}/queue/next`, {
    method: 'POST',
  });

  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Erro ao pegar próxima música');

  return response.json();
}

// ============================================
// ADICIONAR MÚSICAS
// ============================================

export interface NewSongData {
  youtubeId: string;
  artist: string;
  song: string;
  language: 'pt-BR' | 'en' | 'es';
  genre: string;
  duration: string;
}

// Obter o próximo código disponível
export async function getNextSongCode(): Promise<string> {
  const response = await fetch(`${API_BASE}/videos/next-code`);

  if (!response.ok) {
    throw new Error('Erro ao buscar próximo código');
  }

  const data = await response.json();
  return data.code;
}

// Adicionar nova música ao catálogo
export async function addNewSong(songData: NewSongData): Promise<KaraokeVideo> {
  const response = await fetch(`${API_BASE}/videos/add`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(songData),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Erro ao adicionar música');
  }

  const result = await response.json();
  return result.song;
}

// Importar músicas em lote
export interface ImportSongData {
  youtubeId: string;
  artist: string;
  song: string;
  language: 'pt-BR' | 'en' | 'es';
  genre: string;
  duration: string;
  lineNumber: number;
}

export interface ImportResult {
  success: number;
  failed: number;
  errors: { line: number; error: string }[];
  addedSongs: KaraokeVideo[];
}

export async function importSongs(songs: ImportSongData[]): Promise<ImportResult> {
  const response = await fetch(`${API_BASE}/videos/import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ songs }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Erro ao importar músicas');
  }

  return response.json();
}
