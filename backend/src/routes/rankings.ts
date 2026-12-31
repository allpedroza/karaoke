import { getSongByCode } from '../data/songCatalog.js';
import { redeemRankingTicket } from '../services/rankingTickets.js';
import { Router, Request, Response } from 'express';
import {
  recordSession,
  getDailyRanking,
  getOverallRanking,
  getTopSongsLastMonth,
  getPlayerHistory,
  getTopSingers,
} from '../data/database.js';

export const rankingsRoutes = Router();

// Registrar uma sessão de karaokê
rankingsRoutes.post('/session', (req: Request, res: Response) => {
  try {
    const { playerName, songCode, rankingTicket } = req.body ?? {};
    const song = getSongByCode(songCode);
    if (typeof playerName !== 'string' || !playerName.trim() || !song || typeof rankingTicket !== 'string') {
      res.status(400).json({ error: 'Informe nome, música e comprovante de avaliação.' });
      return;
    }
    const score = redeemRankingTicket(rankingTicket, song.code);
    if (score === undefined) {
      res.status(422).json({ error: 'Avaliação inelegível, expirada ou já registrada.' });
      return;
    }
    const session = recordSession(playerName.trim(), song.code, song.song, song.artist, score);
    res.json(session);
  } catch (error) {
    console.error('Erro ao registrar sessão:', error);
    res.status(500).json({ error: 'Erro ao registrar sessão' });
  }
});

// Ranking do dia (Top 5)
rankingsRoutes.get('/daily', (_req: Request, res: Response) => {
  try {
    const ranking = getDailyRanking(5);
    res.json(ranking);
  } catch (error) {
    console.error('Erro ao buscar ranking diário:', error);
    res.status(500).json({ error: 'Erro ao buscar ranking' });
  }
});

// Ranking geral (Top 5)
rankingsRoutes.get('/overall', (_req: Request, res: Response) => {
  try {
    const ranking = getOverallRanking(5);
    res.json(ranking);
  } catch (error) {
    console.error('Erro ao buscar ranking geral:', error);
    res.status(500).json({ error: 'Erro ao buscar ranking' });
  }
});

// Top músicas do mês
rankingsRoutes.get('/top-songs', (_req: Request, res: Response) => {
  try {
    const topSongs = getTopSongsLastMonth(5);
    res.json(topSongs);
  } catch (error) {
    console.error('Erro ao buscar top músicas:', error);
    res.status(500).json({ error: 'Erro ao buscar top músicas' });
  }
});

// Top cantores por número de sessões
rankingsRoutes.get('/top-singers', (_req: Request, res: Response) => {
  try {
    const topSingers = getTopSingers(5);
    res.json(topSingers);
  } catch (error) {
    console.error('Erro ao buscar top cantores:', error);
    res.status(500).json({ error: 'Erro ao buscar top cantores' });
  }
});

// Histórico de um jogador
rankingsRoutes.get('/player/:name', (req: Request, res: Response) => {
  try {
    const history = getPlayerHistory(req.params.name, 10);
    res.json(history);
  } catch (error) {
    console.error('Erro ao buscar histórico:', error);
    res.status(500).json({ error: 'Erro ao buscar histórico' });
  }
});
