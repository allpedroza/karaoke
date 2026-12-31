import { Router, Request, Response } from 'express';
import { evaluateWithClaude } from '../services/claude.js';
import { EvaluationRequestSchema, hasVocalEvidence } from '../services/scoring.js';
import { getSongByCode } from '../data/songCatalog.js';
import { getMelodyMap } from '../data/database.js';
import { readLyrics } from '../services/lyrics.js';
import { issueRankingTicket } from '../services/rankingTickets.js';

export const evaluationRoutes = Router();

evaluationRoutes.post('/evaluate', async (req: Request, res: Response) => {
  const parsed = EvaluationRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados de captura inválidos ou incompletos. Recarregue o aplicativo e grave novamente.' });
    return;
  }
  const data = parsed.data;
  if (!hasVocalEvidence(data.pitchStats.frames)) {
    res.status(422).json({ error: 'Não detectamos voz suficiente para avaliar. Verifique o microfone e tente novamente.' });
    return;
  }
  const song = getSongByCode(data.songCode);
  if (!song) {
    res.status(404).json({ error: 'Música não encontrada no catálogo.' });
    return;
  }
  try {
    const map = getMelodyMap(song.code);
    const evaluation = await evaluateWithClaude({
      ...data,
      songTitle: song.song,
      artist: song.artist,
      language: song.language,
      referenceNotes: map?.status === 'completed' || map?.status === 'ready' ? map.notes : [],
      storedOffset: map?.sync_offset,
      referenceLyrics: await readLyrics(song.code),
    });
    const rankingTicket = issueRankingTicket(song.code, evaluation);
    res.json({ ...evaluation, rankingTicket });
  } catch (error) {
    console.error('Erro na avaliação:', error);
    res.status(500).json({ error: 'Não foi possível avaliar a performance. Tente novamente.' });
  }
});
