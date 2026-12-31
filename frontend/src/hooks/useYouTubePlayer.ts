import { useState, useCallback, useRef, useEffect } from 'react';

interface UseYouTubePlayerOptions {
  onVideoEnded?: () => void;
}

interface UseYouTubePlayerReturn {
  isApiReady: boolean;
  isReady: boolean;
  isPlaying: boolean;
  isEnded: boolean;
  currentTime: number;
  duration: number;
  loadVideo: (videoId: string) => void;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  getPlaybackTime: () => number | null;
  playerRef: React.RefObject<HTMLDivElement>;
}

declare global {
  interface Window {
    YT: {
      Player: new (
        elementId: string | HTMLElement,
        options: {
          videoId?: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (event: { target: YTPlayer }) => void;
            onStateChange?: (event: { data: number }) => void;
          };
        }
      ) => YTPlayer;
      PlayerState: {
        PLAYING: number;
        PAUSED: number;
        ENDED: number;
      };
    };
    onYouTubeIframeAPIReady: () => void;
  }
}

interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  cueVideoById: (videoId: string) => void;
  destroy: () => void;
}

export function useYouTubePlayer(options: UseYouTubePlayerOptions = {}): UseYouTubePlayerReturn {
  const { onVideoEnded } = options;

  const [isApiReady, setIsApiReady] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const playingRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const playerRef = useRef<HTMLDivElement>(null);
  const playerInstanceRef = useRef<YTPlayer | null>(null);
  const timeUpdateRef = useRef<number | null>(null);
  const onVideoEndedRef = useRef(onVideoEnded);

  // Atualizar ref quando callback mudar
  useEffect(() => {
    onVideoEndedRef.current = onVideoEnded;
  }, [onVideoEnded]);

  useEffect(() => {
    // Load YouTube IFrame API
    if (!window.YT?.Player && !document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);
    }

    window.onYouTubeIframeAPIReady = () => {
      setIsApiReady(true);
    };

    // Check if API is already loaded
    if (window.YT && window.YT.Player) {
      setIsApiReady(true);
    }

    return () => {
      if (timeUpdateRef.current !== null) {
        cancelAnimationFrame(timeUpdateRef.current);
        timeUpdateRef.current = null;
      }
      if (playerInstanceRef.current) {
        playerInstanceRef.current.destroy();
        playerInstanceRef.current = null;
        playingRef.current = false;
      }
    };
  }, []);

  const loadVideo = useCallback((videoId: string) => {
    if (!isApiReady || !playerRef.current) return;

    setIsEnded(false);

    if (playerInstanceRef.current) {
      playerInstanceRef.current.cueVideoById(videoId);
      return;
    }

    // A API substitui o elemento recebido por um iframe. Mantenha o host
    // do React intacto para que desmontar/recomeçar não remova o nó errado.
    const target = document.createElement('div');
    target.style.width = '100%';
    target.style.height = '100%';
    playerRef.current.replaceChildren(target);
    playerInstanceRef.current = new window.YT.Player(target, {
      videoId,
      playerVars: {
        autoplay: 0,
        controls: 0,          // Desabilitar controles do YouTube
        modestbranding: 1,
        rel: 0,
        disablekb: 1,         // Desabilitar controle por teclado
        fs: 0,                // Desabilitar botão fullscreen do YouTube
        iv_load_policy: 3,    // Desabilitar anotações
        playsinline: 1,       // Tocar inline em mobile
      },
      events: {
        onReady: (event) => {
          setIsReady(true);
          setDuration(event.target.getDuration());
        },
        onStateChange: (event) => {
          playingRef.current = event.data === window.YT.PlayerState.PLAYING;
          if (timeUpdateRef.current !== null) {
            cancelAnimationFrame(timeUpdateRef.current);
            timeUpdateRef.current = null;
          }
          if (event.data === window.YT.PlayerState.PLAYING) {
            setIsPlaying(true);
            setIsEnded(false);
            // Start time updates using requestAnimationFrame for smooth animation
            const updateTime = () => {
              if (playerInstanceRef.current) {
                setCurrentTime(playerInstanceRef.current.getCurrentTime());
              }
              timeUpdateRef.current = window.requestAnimationFrame(updateTime);
            };
            timeUpdateRef.current = window.requestAnimationFrame(updateTime);
          } else if (event.data === window.YT.PlayerState.ENDED) {
            // Vídeo terminou!
            setIsPlaying(false);
            setIsEnded(true);
            if (timeUpdateRef.current) {
              cancelAnimationFrame(timeUpdateRef.current);
              timeUpdateRef.current = null;
            }
            // Chamar callback
            onVideoEndedRef.current?.();
          } else {
            setIsPlaying(false);
            if (timeUpdateRef.current) {
              cancelAnimationFrame(timeUpdateRef.current);
              timeUpdateRef.current = null;
            }
          }
        },
      },
    });
  }, [isApiReady]);

  const play = useCallback(() => {
    playerInstanceRef.current?.playVideo();
  }, []);

  const pause = useCallback(() => {
    playingRef.current = false;
    playerInstanceRef.current?.pauseVideo();
  }, []);

  const seekTo = useCallback((seconds: number) => {
    setIsEnded(false);
    setCurrentTime(seconds);
    playerInstanceRef.current?.seekTo(seconds, true);
  }, []);

  const getPlaybackTime = useCallback(() => {
    if (!playingRef.current || !playerInstanceRef.current) return null;
    const time = playerInstanceRef.current.getCurrentTime();
    return Number.isFinite(time) && time >= 0 ? time : null;
  }, []);

  return {
    isApiReady,
    isReady,
    isPlaying,
    isEnded,
    currentTime,
    duration,
    loadVideo,
    play,
    pause,
    seekTo,
    getPlaybackTime,
    playerRef,
  };
}
