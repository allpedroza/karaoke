// Serviço de efeitos sonoros
// Usa arquivos de áudio se disponíveis, senão gera sons via Web Audio API

let audioContext: AudioContext | null = null;
let soundSession = 0;
let currentAudio: HTMLAudioElement | null = null;
let drumRollAudio: HTMLAudioElement | null = null;
let drumRollSource: AudioBufferSourceNode | null = null;
let isDrumRollPlaying = false;

function getAudioContext(): AudioContext {
  if (!audioContext) {
    audioContext = new AudioContext();
  }
  return audioContext;
}

// Cache para verificar se arquivos existem
const audioFileCache: Record<string, boolean> = {};

async function checkAudioFile(path: string): Promise<boolean> {
  if (audioFileCache[path] !== undefined) {
    return audioFileCache[path];
  }

  try {
    const response = await fetch(path, { method: 'HEAD' });
    audioFileCache[path] = response.ok;
    return response.ok;
  } catch {
    audioFileCache[path] = false;
    return false;
  }
}

async function playAudioFile(path: string): Promise<boolean> {
  const session = soundSession;
  const exists = await checkAudioFile(path);
  if (soundSession !== session) return false;
  if (!exists) return false;

  return new Promise((resolve) => {
    currentAudio = new Audio(path);
    currentAudio.volume = 0.7;
    currentAudio.onended = () => resolve(true);
    currentAudio.onerror = () => resolve(false);
    currentAudio.play().catch(() => resolve(false));
  });
}

// ============================================
// RUFAR DE TAMBORES (LOOP CONTÍNUO)
// ============================================

// Buffer para fallback do drum roll
let drumRollBuffer: AudioBuffer | null = null;

async function createDrumRollBuffer(): Promise<AudioBuffer> {
  const ctx = getAudioContext();
  const duration = 2; // 2 segundos para o loop
  const bufferSize = ctx.sampleRate * duration;
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < bufferSize; i++) {
    const t = i / ctx.sampleRate;
    const rollFrequency = 20 + Math.sin(t * 0.5) * 5; // Frequência variável para som mais interessante
    const rollPattern = Math.sin(2 * Math.PI * rollFrequency * t);
    const envelope = 0.5 + Math.sin(t * Math.PI / duration) * 0.3; // Envelope suave para loop
    const noise = (Math.random() * 2 - 1) * 0.5;
    const drumTone = Math.sin(2 * Math.PI * 100 * t) * 0.3;
    data[i] = (noise * 0.6 + drumTone * 0.4) * envelope * (0.5 + Math.abs(rollPattern) * 0.5);
  }

  return buffer;
}

/**
 * Inicia o rufar de tambores em loop contínuo.
 * O som continua até que stopDrumRoll() seja chamado.
 */
export async function startDrumRollLoop(): Promise<void> {
  if (isDrumRollPlaying) return;
  isDrumRollPlaying = true;

  // Tentar usar arquivo de áudio primeiro (com loop)
  const exists = await checkAudioFile('/sounds/drumroll.mp3');
  
  // Se stopDrumRoll foi chamado enquanto esperávamos a verificação do arquivo
  if (!isDrumRollPlaying) return;

  if (exists) {
    drumRollAudio = new Audio('/sounds/drumroll.mp3');
    drumRollAudio.volume = 0.7;
    drumRollAudio.play().catch(() => {
      // Se falhar, usar fallback
      playDrumRollFallbackLoop();
    });
    return;
  }

  // Fallback: usar Web Audio API com loop
  await playDrumRollFallbackLoop();
}

async function playDrumRollFallbackLoop(): Promise<void> {
  const ctx = getAudioContext();

  if (!drumRollBuffer) {
    drumRollBuffer = await createDrumRollBuffer();
  }

  const playLoop = () => {
    if (!isDrumRollPlaying) return;

    drumRollSource = ctx.createBufferSource();
    drumRollSource.buffer = drumRollBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 800;

    const gainNode = ctx.createGain();
    gainNode.gain.value = 0.4;

    drumRollSource.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(ctx.destination);

    drumRollSource.onended = () => {
      if (isDrumRollPlaying) {
        playLoop(); // Continuar o loop
      }
    };

    drumRollSource.start();
  };

  playLoop();
}

/**
 * Para o rufar de tambores.
 */
export function stopDrumRoll(): void {
  isDrumRollPlaying = false;

  if (drumRollAudio) {
    drumRollAudio.pause();
    drumRollAudio.currentTime = 0;
    drumRollAudio = null;
  }

  if (drumRollSource) {
    try {
      drumRollSource.stop();
    } catch {
      // Ignorar erro se já parou
    }
    drumRollSource = null;
  }
}

// Manter compatibilidade com código antigo (função antiga)
export async function playDrumRoll(durationMs: number = 3000): Promise<void> {
  await startDrumRollLoop();
  return new Promise(resolve => setTimeout(() => {
    stopDrumRoll();
    resolve();
  }, durationMs));
}

// ============================================
// APLAUSOS
// ============================================
export async function playApplause(intensity: 'high' | 'medium' | 'low', durationMs: number = 4000): Promise<void> {
  // Tentar usar arquivo de áudio primeiro
  const filename = intensity === 'high' ? 'applause-high.mp3' : 'applause-medium.mp3';
  const session = soundSession;
  const played = await playAudioFile(`/sounds/${filename}`);
  if (played || session !== soundSession) return;

  // Fallback: gerar som
  const ctx = getAudioContext();
  const duration = durationMs / 1000;
  const bufferSize = ctx.sampleRate * duration;
  const buffer = ctx.createBuffer(2, bufferSize, ctx.sampleRate);
  const leftData = buffer.getChannelData(0);
  const rightData = buffer.getChannelData(1);

  const clapRate = intensity === 'high' ? 25 : intensity === 'medium' ? 15 : 8;
  const volume = intensity === 'high' ? 0.6 : intensity === 'medium' ? 0.4 : 0.25;
  const numLayers = intensity === 'high' ? 8 : intensity === 'medium' ? 5 : 3;

  for (let layer = 0; layer < numLayers; layer++) {
    const layerOffset = Math.random() * 0.1;
    const layerPan = (Math.random() - 0.5) * 2;

    for (let i = 0; i < bufferSize; i++) {
      const t = i / ctx.sampleRate + layerOffset;
      const progress = t / duration;

      let envelope = 1;
      if (progress < 0.1) envelope = progress / 0.1;
      else if (progress > 0.7) envelope = (1 - progress) / 0.3;

      const clapPhase = (t * clapRate + layer * 0.37) % 1;
      if (clapPhase < 0.15) {
        const clapDecay = Math.exp(-clapPhase * 30);
        const noise = (Math.random() * 2 - 1) * clapDecay;
        const leftGain = 0.5 + layerPan * 0.5;
        const rightGain = 0.5 - layerPan * 0.5;
        leftData[i] += noise * envelope * volume * leftGain / numLayers;
        rightData[i] += noise * envelope * volume * rightGain / numLayers;
      }
    }
  }

  // Adicionar "woohoo" para aplausos intensos
  if (intensity === 'high') {
    for (let w = 0; w < 3; w++) {
      const woohooTime = 0.5 + Math.random() * 2;
      const woohooStart = Math.floor(woohooTime * ctx.sampleRate);
      const woohooDuration = 0.3 * ctx.sampleRate;

      for (let i = 0; i < woohooDuration && woohooStart + i < bufferSize; i++) {
        const t = i / ctx.sampleRate;
        const freq = 400 + Math.sin(t * 10) * 100;
        const env = Math.sin(Math.PI * i / woohooDuration) * 0.15;
        const sample = Math.sin(2 * Math.PI * freq * t) * env;
        leftData[woohooStart + i] += sample * (0.3 + Math.random() * 0.4);
        rightData[woohooStart + i] += sample * (0.3 + Math.random() * 0.4);
      }
    }
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 200;

  const gainNode = ctx.createGain();
  gainNode.gain.value = 1;

  source.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(ctx.destination);
  source.start();

  return new Promise(resolve => setTimeout(resolve, durationMs));
}

// ============================================
// PARAR TODOS OS SONS
// ============================================
export function stopAllSounds(): void {
  soundSession++;
  // Parar rufar de tambores
  stopDrumRoll();

  // Parar áudio HTML5
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }

  // Fechar Web Audio context
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }

  // Limpar buffer do drum roll para recriá-lo com novo context
  drumRollBuffer = null;
}
