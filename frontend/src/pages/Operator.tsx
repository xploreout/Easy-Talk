import { useState, useRef, useCallback, useEffect } from 'react';
import { useTranslationSocket, type ServerMessage } from '../hooks/useTranslationSocket';

const LANGUAGES = [
  'Spanish',
  'French',
  'Portuguese (Brazil)',
  'Mandarin Chinese',
  'Cantonese',
  'Arabic',
  'Korean',
  'Swahili',
  'Hindi',
  'Vietnamese',
  'Haitian Creole',
  'Tagalog',
  'Indonesian',
  'Amharic',
  'Japanese',
  'German',
  'Italian',
  'Russian',
  'Ukrainian',
  'Yoruba',
  'Igbo',
  'Somali',
];

interface QrData {
  qr: string;
  url: string;
}

export default function Operator() {
  const [language, setLanguage] = useState('Spanish');
  const [isRecording, setIsRecording] = useState(false);
  const [viewerCount, setViewerCount] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [status, setStatus] = useState('Ready — press Start to begin');
  const [isError, setIsError] = useState(false);
  const [qrData, setQrData] = useState<QrData | null>(null);

  const isRecordingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // ── WebSocket ──────────────────────────────────────────────────────────────
  const { connected, send } = useTranslationSocket('operator', (msg: ServerMessage) => {
    setIsError(false);
    if (msg.type === 'viewer_count') setViewerCount(msg.count as number);
    else if (msg.type === 'transcript') setTranscript(msg.text as string);
    else if (msg.type === 'status') setStatus(msg.message as string);
    else if (msg.type === 'error') { setStatus(msg.message as string); setIsError(true); }
  });

  // ── QR code ────────────────────────────────────────────────────────────────
  useEffect(() => {
    fetch('/qr')
      .then((r) => r.json())
      .then((data: QrData) => setQrData(data))
      .catch(() => setStatus('Could not load QR code'));
  }, []);

  // ── Language ───────────────────────────────────────────────────────────────
  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const lang = e.target.value;
    setLanguage(lang);
    send(JSON.stringify({ type: 'language', language: lang }));
  };

  // ── Recording (4-second cycling segments for clean Whisper input) ──────────
  const doRecordCycle = useCallback(
    (stream: MediaStream) => {
      if (!isRecordingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        return;
      }

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';

      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = () => {
        if (chunks.length && isRecordingRef.current) {
          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size > 500) send(blob); // skip silence / warmup blobs
        }
        doRecordCycle(stream);
      };

      recorder.start();
      setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, 4000);
    },
    [send]
  );

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      isRecordingRef.current = true;
      setIsRecording(true);
      setStatus('Recording…');
      setIsError(false);
      send(JSON.stringify({ type: 'language', language }));
      doRecordCycle(stream);
    } catch {
      setStatus('Microphone access denied — please allow mic permissions and try again.');
      setIsError(true);
    }
  };

  const stopRecording = () => {
    isRecordingRef.current = false;
    setIsRecording(false);
    setStatus('Stopped');
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-[#f5f4f1]">
      {/* Header */}
      <header className="bg-[#1a3a5c] text-white px-6 py-4 flex items-center justify-between shadow-lg">
        <div className="flex items-center gap-4">
          <span className="text-3xl opacity-80">✝</span>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Live Translation Console</h1>
            <p className="text-sm opacity-60 mt-0.5">ACBCC Church</p>
          </div>
        </div>
        <div
          className={`flex items-center gap-2 text-sm font-semibold px-4 py-1.5 rounded-full
            ${connected ? 'bg-white/10' : 'bg-white/5 opacity-60'}`}
        >
          <span
            className={`w-2 h-2 rounded-full inline-block
              ${connected ? 'bg-green-400 shadow-[0_0_6px_#4ade80]' : 'bg-red-400'}`}
          />
          {connected ? 'Connected' : 'Reconnecting…'}
        </div>
      </header>

      {/* Main grid */}
      <main className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 p-6 max-w-5xl mx-auto w-full">
        {/* Controls card */}
        <section className="bg-white rounded-2xl shadow-md border border-gray-200 p-7">
          <h2 className="text-xs font-bold uppercase tracking-widest text-[#1a3a5c] pb-3 mb-6
            border-b-2 border-[#f0e6c8]">
            Translation Settings
          </h2>

          {/* Language selector */}
          <div className="mb-6">
            <label htmlFor="lang" className="block text-xs font-bold uppercase tracking-wider
              text-gray-500 mb-2">
              Translate To
            </label>
            <div className="relative">
              <select
                id="lang"
                value={language}
                onChange={handleLanguageChange}
                disabled={isRecording}
                className="w-full appearance-none border-2 border-gray-200 rounded-xl px-4 py-3
                  text-sm bg-[#f5f4f1] text-gray-800 cursor-pointer pr-10
                  focus:outline-none focus:border-[#1a3a5c] transition-colors
                  disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2
                text-gray-400 text-xs">▼</span>
            </div>
          </div>

          {/* Record button */}
          <button
            onClick={isRecording ? stopRecording : startRecording}
            disabled={!connected}
            className={`w-full py-4 rounded-xl text-white font-bold text-base flex items-center
              justify-center gap-3 transition-all duration-200 mb-5
              disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none
              ${isRecording
                ? 'bg-gradient-to-br from-red-700 to-red-500 shadow-[0_4px_14px_rgba(185,59,59,0.5)] animate-pulse hover:brightness-110'
                : 'bg-gradient-to-br from-[#1a3a5c] to-[#24527f] shadow-[0_4px_14px_rgba(26,58,92,0.35)] hover:shadow-[0_6px_20px_rgba(26,58,92,0.5)] hover:-translate-y-0.5 active:translate-y-0'
              }`}
          >
            {isRecording ? (
              <>
                <span className="w-2.5 h-2.5 rounded-full bg-white animate-[blink_1s_ease-in-out_infinite] inline-block" />
                Stop Recording
              </>
            ) : (
              <>🎙 Start Recording</>
            )}
          </button>

          {/* Status */}
          <div
            className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm mb-5
              ${isError
                ? 'bg-red-50 border border-red-200 text-red-700'
                : 'bg-blue-50 border border-blue-100 text-[#1a3a5c]'
              }`}
          >
            <span className="text-xs">{isError ? '⚠' : '●'}</span>
            <span>{status}</span>
          </div>

          {/* Last transcript */}
          {transcript && (
            <div className="bg-[#f0e6c8] border-l-4 border-[#c9a84c] rounded-r-xl px-4 py-3">
              <span className="block text-xs font-bold uppercase tracking-wider text-[#8a6a20] mb-1">
                Last heard (original)
              </span>
              <p className="text-sm text-[#1a3a5c] italic leading-relaxed">
                "{transcript}"
              </p>
            </div>
          )}
        </section>

        {/* QR code card */}
        <section className="bg-white rounded-2xl shadow-md border border-gray-200 p-7
          flex flex-col items-center text-center">
          <h2 className="text-xs font-bold uppercase tracking-widest text-[#1a3a5c] pb-3 mb-4
            border-b-2 border-[#f0e6c8] w-full text-left">
            Congregation Access
          </h2>

          <p className="text-sm text-gray-500 mb-6 leading-relaxed">
            Listeners scan this code to follow along in <strong>{language}</strong>.
            No app needed — works in any browser.
          </p>

          <div className="p-4 bg-white rounded-2xl border-2 border-gray-200
            shadow-sm mb-4">
            {qrData ? (
              <img src={qrData.qr} alt="Viewer QR Code" className="w-48 h-48 block" />
            ) : (
              <div className="w-48 h-48 flex items-center justify-center text-gray-400 text-sm">
                Generating QR…
              </div>
            )}
          </div>

          {qrData?.url && (
            <p className="text-xs text-gray-400 font-mono break-all px-3 py-2
              bg-gray-50 rounded-lg border border-gray-200 mb-5 w-full">
              {qrData.url}
            </p>
          )}

          <div className="flex items-center gap-2 text-[#1a3a5c] font-medium text-sm
            bg-blue-50 border border-blue-100 rounded-full px-5 py-2.5">
            <span>👥</span>
            <strong className="text-base">{viewerCount}</strong>
            <span>listener{viewerCount !== 1 ? 's' : ''} connected</span>
          </div>
        </section>
      </main>
    </div>
  );
}
