import { useState, useRef, useCallback } from 'react';
import { useTranslationSocket, type ServerMessage } from '../hooks/useTranslationSocket';

interface Caption {
  id: number;
  text: string;
}

const MAX_CAPTIONS = 3;

export default function Viewer() {
  const [language, setLanguage] = useState('');
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [audioStatus, setAudioStatus] = useState<'idle' | 'playing' | 'blocked'>('idle');
  const [pendingAudio, setPendingAudio] = useState<string | null>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);

  // ── Audio ──────────────────────────────────────────────────────────────────
  const playAudio = useCallback(async (base64Audio: string) => {
    currentAudioRef.current?.pause();
    currentAudioRef.current = null;

    const audio = new Audio(`data:audio/mp3;base64,${base64Audio}`);
    currentAudioRef.current = audio;
    audio.onended = () => setAudioStatus('idle');
    audio.onerror = () => setAudioStatus('idle');

    try {
      await audio.play();
      setAudioStatus('playing');
      setPendingAudio(null);
    } catch {
      // Browser blocked autoplay — show tap prompt
      setAudioStatus('blocked');
      setPendingAudio(base64Audio);
    }
  }, []);

  const handleEnableAudio = useCallback(async () => {
    if (pendingAudio) await playAudio(pendingAudio);
  }, [pendingAudio, playAudio]);

  // ── WebSocket ──────────────────────────────────────────────────────────────
  const { connected } = useTranslationSocket('viewer', (msg: ServerMessage) => {
    if (msg.type === 'connected' || (msg.type === 'status' && msg.language)) {
      if (msg.language) setLanguage(msg.language as string);
    } else if (msg.type === 'language') {
      setLanguage(msg.language as string);
    } else if (msg.type === 'translation') {
      if (msg.language) setLanguage(msg.language as string);
      setCaptions((prev) => [
        ...prev.slice(-(MAX_CAPTIONS - 1)),
        { id: Date.now(), text: msg.translated as string },
      ]);
      void playAudio(msg.audio as string);
    }
  });

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen min-h-dvh flex flex-col bg-[#1a3a5c] text-white select-none">
      {/* Header */}
      <header className="flex items-center justify-between px-5 py-3.5
        border-b border-white/10 bg-black/15 shrink-0">
        <div className={`flex items-center gap-2 text-xs font-bold tracking-widest uppercase
          ${connected ? '' : 'opacity-50'}`}>
          <span
            className={`w-2.5 h-2.5 rounded-full inline-block
              ${connected
                ? 'bg-red-500 shadow-[0_0_8px_#ef4444] animate-pulse'
                : 'bg-white/30'
              }`}
          />
          {connected ? 'LIVE' : 'Connecting…'}
        </div>
        {language && (
          <span className="text-sm font-semibold bg-[#c9a84c] text-[#1a3a5c]
            px-4 py-1 rounded-full">
            {language}
          </span>
        )}
      </header>

      {/* Enable audio prompt */}
      {audioStatus === 'blocked' && (
        <div className="shrink-0 flex justify-center pt-4 px-4">
          <button
            onClick={handleEnableAudio}
            className="bg-[#c9a84c] text-[#1a3a5c] font-bold px-7 py-3 rounded-full
              text-sm shadow-lg hover:opacity-90 transition-opacity active:scale-95"
          >
            🔊 Tap to Enable Audio
          </button>
        </div>
      )}

      {/* Captions area */}
      <main className="flex-1 flex flex-col justify-end px-6 pb-4 pt-6 gap-4 overflow-hidden">
        {captions.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-4">
            <span className="text-6xl opacity-15">✝</span>
            <p className="text-lg font-medium opacity-40">Waiting for translation…</p>
            {language && (
              <p className="text-sm opacity-30">
                You will hear the sermon in {language}
              </p>
            )}
          </div>
        ) : (
          captions.map((caption, i) => {
            const isCurrent = i === captions.length - 1;
            return (
              <p
                key={caption.id}
                className={`font-serif leading-relaxed px-5 py-4 rounded-xl transition-all
                  ${isCurrent
                    ? 'text-[clamp(18px,4vw,24px)] text-white bg-white/10 border-l-4 border-[#c9a84c]'
                    : 'text-[clamp(14px,3vw,17px)] text-white/40 italic'
                  }`}
              >
                {caption.text}
              </p>
            );
          })
        )}
      </main>

      {/* Footer */}
      <footer className="shrink-0 px-5 py-3 border-t border-white/8 bg-black/15">
        <span className="text-xs text-white/40 flex items-center gap-2">
          {audioStatus === 'playing' ? (
            <>
              <span className="animate-bounce inline-block">♪</span>
              Audio playing
            </>
          ) : (
            <><span>🔇</span> Waiting for audio</>
          )}
        </span>
      </footer>
    </div>
  );
}
