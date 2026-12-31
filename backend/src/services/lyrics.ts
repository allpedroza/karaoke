import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Arquivos locais opcionais, identificados pelo código validado no catálogo.
export async function readLyrics(code: string): Promise<string | undefined> {
  const directory = process.env.KARAOKE_LYRICS_DIR;
  if (!directory || !/^[a-zA-Z0-9_-]+$/.test(code)) return;
  try {
    return await readFile(join(directory, code + '.txt'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Letra local indisponível para', code);
    return;
  }
}

function tokens(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

// Maior subsequência comum, em ordem e sem reutilizar palavras. O denominador
// inclui omissões e inserções. Limita custo a 4 milhões de comparações.
export function assessLyrics(transcription: string, duration: number, reference = '') {
  const heard = tokens(transcription);
  const expected = tokens(reference);
  if (!heard.length || !heard.some(word => /\p{L}/u.test(word))) {
    return { score: null, detail: 'Sem transcrição disponível. Verifique o reconhecimento de voz do navegador.' };
  }
  if (heard.length > 2000 || expected.length > 2000) {
    return { score: null, detail: 'O texto excedeu o limite de comparação de 2.000 palavras.' };
  }
  if (!expected.length) {
    if (heard.length < 3 || new Set(heard).size < 2) {
      return { score: null, detail: 'Poucas palavras distintas para estimar a cobertura da letra.' };
    }
    const coverage = Math.min(1, heard.length / Math.max(1, duration / 60 * 20));
    return {
      score: Math.round(100 * coverage), estimated: true,
      detail: `Sem letra de referência. Cobertura estimada pelas ${heard.length} palavras reconhecidas e pela duração, sem verificar o texto cantado.`,
    };
  }
  const row = new Uint16Array(expected.length + 1);
  for (const word of heard) {
    let diagonal = 0;
    for (let j = 1; j <= expected.length; j++) {
      const above = row[j];
      row[j] = word === expected[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
      diagonal = above;
    }
  }
  const matches = row[expected.length];
  return {
    score: Math.round(200 * matches / (heard.length + expected.length)),
    detail: `${matches} de ${expected.length} palavras da referência local apareceram em ordem. Palavras extras e omissões reduzem a nota.`,
  };
}
