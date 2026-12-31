import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { EvaluateRequest, PerformanceEvaluation, ReferenceNote, scorePerformance } from './scoring.js';

const FeedbackSchema = z.object({ encouragement: z.string().trim().min(1).max(300) });

interface EvaluationInput extends EvaluateRequest {
  songTitle: string;
  artist: string;
  language: string;
  referenceNotes?: ReferenceNote[];
  referenceLyrics?: string;
  storedOffset?: number;
}

// Claude só personaliza o incentivo. A nota é calculada com evidências mensuráveis,
// inclusive quando a API não está configurada, falha ou devolve JSON inválido.
export async function evaluateWithClaude(input: EvaluationInput): Promise<PerformanceEvaluation> {
  const result = scorePerformance(input, input.referenceNotes, input.storedOffset, input.referenceLyrics);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || result.overallScore === null) return result;
  try {
    const client = new Anthropic({ apiKey, timeout: 12000, maxRetries: 0 });
    const response = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
      max_tokens: 200,
      temperature: 0.4,
      system: 'Você é um jurado de karaokê encorajador. Responda somente JSON com a chave encouragement (até 300 caracteres). Use os dados fornecidos e não altere notas, não afirme ter ouvido áudio ou conferido a letra, nem faça afirmações sem evidência.',
      messages: [{
        role: 'user',
        content: JSON.stringify({
          score: result.overallScore, dimensions: result.dimensions, provisional: result.provisional,
        }),
      }],
    });
    const raw = response.content.filter(block => block.type === 'text').map(block => block.text).join('').trim();
    const feedback = FeedbackSchema.parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')));
    return { ...result, encouragement: feedback.encouragement, feedbackSource: 'claude' };
  } catch (error) {
    console.warn('Feedback Claude indisponível; mantendo avaliação local.', error instanceof Error ? error.name : 'erro');
    return result;
  }
}
