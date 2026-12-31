import { analyzeGuide, GUIDE_LIMIT, GUIDE_RATE } from '../../../backend/src/shared/vocalGuide';

type GuideStatus = 'completed' | 'processing' | 'missing' | 'error';

export async function requestGuide(code: string, start: boolean, signal?: AbortSignal): Promise<GuideStatus> {
  const response = await fetch(`/api/melody/${encodeURIComponent(code)}/prepare`, {
    method: start ? 'POST' : 'GET', signal, cache: 'no-store',
  });
  if (!response.ok) throw new Error('Não foi possível consultar a preparação da guia.');
  const state = await response.json();
  if (state.status === 'error') throw new Error(state.message);
  return state.status;
}

export function prefetchGuide(code: string) {
  // O player consulta o estado novamente e permite repetir a tentativa.
  void requestGuide(code, true).catch(() => {});
}

// Decodifica o arquivo escolhido pelo usuário no próprio navegador.
// Só as notas e a duração seguem para o backend.
export async function importGuide(code: string, file: File, signal: AbortSignal) {
  if (file.size > 80 * 1024 * 1024) throw new Error('Escolha uma guia de até 80 MB.');
  const context = new OfflineAudioContext(1, 1, GUIDE_RATE);
  const buffer = await context.decodeAudioData(await file.arrayBuffer());
  signal.throwIfAborted();
  if (buffer.duration > GUIDE_LIMIT) throw new Error('Escolha uma guia de até 15 minutos.');
  const mono = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += data[i] / buffer.numberOfChannels;
  }
  const map = await analyzeGuide(mono, signal);
  signal.throwIfAborted();
  const response = await fetch(`/api/melody/${encodeURIComponent(code)}/guide`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(map),
  });
  if (response.status === 409) return; // Outro cliente já adiantou a preparação.
  if (!response.ok) throw new Error((await response.json()).error || 'Não foi possível salvar a guia.');
}
