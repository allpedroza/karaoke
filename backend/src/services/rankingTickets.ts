import { randomUUID } from 'node:crypto';
import type { PerformanceEvaluation } from './scoring.js';

// O app usa um único backend local. Somente avaliações elegíveis recebem um
// comprovante temporário. O cliente não escolhe a nota que entra no ranking.
interface Ticket { songCode: string; score: number; expires: number }
const tickets = new Map<string, Ticket>();

export function issueRankingTicket(songCode: string, evaluation: PerformanceEvaluation) {
  if (evaluation.provisional || evaluation.confidence.level !== 'high' || evaluation.overallScore === null) return;
  const now = Date.now();
  for (const [id, ticket] of tickets) if (ticket.expires <= now) tickets.delete(id);
  if (tickets.size >= 1000) tickets.delete(tickets.keys().next().value!);
  const id = randomUUID();
  tickets.set(id, { songCode, score: evaluation.overallScore, expires: now + 300_000 });
  return id;
}

export function redeemRankingTicket(id: string, songCode: string) {
  const ticket = tickets.get(id);
  if (!ticket || ticket.songCode !== songCode || ticket.expires <= Date.now()) return;
  tickets.delete(id);
  return ticket.score;
}
