import 'dotenv/config';
import express, { Request, Response } from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import OpenAI from 'openai';
import { v2 as googleTranslateV2 } from '@google-cloud/translate';
import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';
import os from 'os';

// ---------------------------------------------------------------------------
// Language code map  (display name → BCP-47 used by Google Translate)
// ---------------------------------------------------------------------------

const LANGUAGE_CODES: Record<string, string> = {
  'Spanish': 'es',
  'French': 'fr',
  'Portuguese (Brazil)': 'pt',
  'Mandarin Chinese': 'zh-CN',
  'Cantonese': 'zh-TW',
  'Arabic': 'ar',
  'Korean': 'ko',
  'Swahili': 'sw',
  'Hindi': 'hi',
  'Vietnamese': 'vi',
  'Haitian Creole': 'ht',
  'Tagalog': 'tl',
  'Indonesian': 'id',
  'Amharic': 'am',
  'Japanese': 'ja',
  'German': 'de',
  'Italian': 'it',
  'Russian': 'ru',
  'Ukrainian': 'uk',
  'Yoruba': 'yo',
  'Igbo': 'ig',
  'Somali': 'so',
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SessionState {
  language: string;
  viewers: Set<WebSocket>;
  operator: WebSocket | null;
  processing: boolean;
}

type TranslationProvider = 'gpt-4o' | 'google';

interface TranslationResult {
  text: string;
  provider: TranslationProvider;
}

type ServerMessageType =
  | 'connected'
  | 'status'
  | 'error'
  | 'transcript'
  | 'viewer_count'
  | 'translation'
  | 'language';

interface ServerMessage {
  type: ServerMessageType;
  [key: string]: unknown;
}

interface ControlMessage {
  type: 'language';
  language: string;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Google Translate client — only initialised when an API key is provided
const googleTranslate = process.env.GOOGLE_TRANSLATE_API_KEY
  ? new googleTranslateV2.Translate({ key: process.env.GOOGLE_TRANSLATE_API_KEY })
  : null;

const PORT = Number(process.env.PORT) || 3000;

const state: SessionState = {
  language: 'Spanish',
  viewers: new Set(),
  operator: null,
  processing: false,
};

// ---------------------------------------------------------------------------
// HTTP routes
// ---------------------------------------------------------------------------

app.use(express.static(path.join(__dirname, '../../frontend/dist')));

app.get('/qr', async (_req: Request, res: Response) => {
  const baseUrl = process.env.VIEWER_BASE_URL ?? `http://${getLocalIP()}:${PORT}`;
  const viewerUrl = `${baseUrl}/viewer`;
  try {
    const qrDataUrl = await QRCode.toDataURL(viewerUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#1a3a5c', light: '#ffffff' },
    });
    res.json({ qr: qrDataUrl, url: viewerUrl });
  } catch {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

// Catch-all → serve React SPA (handles /viewer client-side route)
app.get('*', (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '../../frontend/dist/index.html'));
});

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

wss.on('connection', (ws: WebSocket, req) => {
  const params = new URLSearchParams((req.url ?? '').replace(/^\/\??/, ''));
  const role = params.get('role') ?? 'viewer';

  if (role === 'operator') {
    state.operator?.close();
    state.operator = ws;
    handleOperator(ws);
    send(ws, { type: 'connected', role: 'operator' });
    broadcastToViewers({ type: 'status', message: 'Operator connected' });
    console.log('[operator] connected');
  } else {
    state.viewers.add(ws);
    send(ws, { type: 'connected', role: 'viewer', language: state.language });
    broadcastViewerCount();
    console.log(`[viewer] connected — total: ${state.viewers.size}`);

    ws.on('close', () => {
      state.viewers.delete(ws);
      broadcastViewerCount();
      console.log(`[viewer] disconnected — total: ${state.viewers.size}`);
    });
  }
});

function handleOperator(ws: WebSocket): void {
  ws.on('message', async (data: Buffer | string, isBinary: boolean) => {
    if (!isBinary) {
      try {
        const msg = JSON.parse(data.toString()) as ControlMessage;
        if (msg.type === 'language') {
          state.language = msg.language;
          console.log(`[operator] language → ${state.language}`);
          broadcastToViewers({ type: 'language', language: state.language });
          send(ws, { type: 'status', message: `Language set to ${state.language}` });
        }
      } catch {
        /* ignore malformed control messages */
      }
      return;
    }

    await processAudioChunk(data as Buffer, ws);
  });

  ws.on('close', () => {
    state.operator = null;
    broadcastToViewers({ type: 'status', message: 'Operator disconnected' });
    console.log('[operator] disconnected');
  });
}

// ---------------------------------------------------------------------------
// Audio processing pipeline
// ---------------------------------------------------------------------------

async function processAudioChunk(audioData: Buffer, operatorWs: WebSocket): Promise<void> {
  if (state.processing) {
    console.log('[pipeline] busy — skipping chunk');
    return;
  }
  state.processing = true;

  const tmpFile = path.join(os.tmpdir(), `sermon-${Date.now()}.webm`);

  try {
    fs.writeFileSync(tmpFile, audioData);

    // 1 — Transcribe with Whisper
    send(operatorWs, { type: 'status', message: 'Transcribing…' });
    const transcription = await openai.audio.transcriptions.create({
      file: fs.createReadStream(tmpFile),
      model: 'whisper-1',
    });

    const originalText = transcription.text.trim();
    if (!originalText || originalText.length < 3) return;

    console.log(`[whisper] "${originalText}"`);
    send(operatorWs, { type: 'transcript', text: originalText });

    // 2 — Translate (GPT-4o with guardrails, Google Translate as fallback)
    send(operatorWs, { type: 'status', message: `Translating to ${state.language}…` });
    const { text: translatedText, provider } = await translateWithFallback(originalText, state.language);
    console.log(`[${provider} → ${state.language}] "${translatedText}"`);

    // 3 — Text-to-speech
    send(operatorWs, { type: 'status', message: 'Generating audio…' });
    const ttsResponse = await openai.audio.speech.create({
      model: 'tts-1',
      voice: 'nova',      // warm, clear voice suited for sermon delivery
      input: translatedText,
    });

    const audioBuffer = Buffer.from(await ttsResponse.arrayBuffer());

    // 4 — Broadcast to all viewers
    broadcastToViewers({
      type: 'translation',
      original: originalText,
      translated: translatedText,
      language: state.language,
      audio: audioBuffer.toString('base64'),
      provider,
    });

    const providerLabel = provider === 'google' ? ' (via Google Translate)' : '';
    send(operatorWs, {
      type: 'status',
      message: `Delivered to ${state.viewers.size} listener(s)${providerLabel}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[pipeline] error:', message);
    send(operatorWs, { type: 'error', message });
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    state.processing = false;
  }
}

// ---------------------------------------------------------------------------
// Translation with biblical guardrails
// ---------------------------------------------------------------------------

async function translateWithGuardrails(text: string, targetLanguage: string): Promise<string> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content: `You are a professional church interpreter specializing in live sermon translation.
Translate the provided text into ${targetLanguage}.

GUARDRAILS — follow these strictly:
1. TONE: Use a natural, warm, pastoral sermon tone appropriate for Christian worship. Avoid robotic or overly literal phrasing.
2. BIBLICAL ALIGNMENT: Ensure all word choices align with biblical Christian values. Translate biblical terms (grace, salvation, redemption, etc.) using their established theological equivalents in the target language.
3. NO PROFANITY: Never include profanity, vulgarity, or inappropriate language under any circumstances.
4. SCRIPTURE REFERENCES: If the original contains a scripture reference (e.g., "John 3:16", "Psalm 23:1"), translate it accurately — do NOT alter chapter or verse numbers.
5. NO FABRICATED VERSES: Do NOT invent, add, or imply scripture references that were not present in the original text. This is critical.
6. OUTPUT: Return ONLY the translated text. No notes, no explanations, no quotation marks.`,
      },
      { role: 'user', content: text },
    ],
  });

  return response.choices[0].message.content?.trim() ?? text;
}

// ---------------------------------------------------------------------------
// Translation fallback — tries GPT-4o first, falls back to Google Translate
// ---------------------------------------------------------------------------

async function translateWithFallback(
  text: string,
  targetLanguage: string
): Promise<TranslationResult> {
  // Primary: GPT-4o with biblical guardrails
  try {
    const translated = await translateWithGuardrails(text, targetLanguage);
    return { text: translated, provider: 'gpt-4o' };
  } catch (primaryErr) {
    const reason = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    console.warn(`[translate] GPT-4o failed (${reason}) — trying Google Translate`);
  }

  // Fallback: Google Translate (if key is configured)
  if (!googleTranslate) {
    throw new Error('GPT-4o translation failed and no GOOGLE_TRANSLATE_API_KEY is configured.');
  }

  const langCode = LANGUAGE_CODES[targetLanguage] ?? 'es';
  const [translation] = await googleTranslate.translate(text, langCode);
  return { text: translation, provider: 'google' };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function send(ws: WebSocket, data: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcastToViewers(data: ServerMessage): void {
  const message = JSON.stringify(data);
  state.viewers.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(message);
  });
}

function broadcastViewerCount(): void {
  if (state.operator) {
    send(state.operator, { type: 'viewer_count', count: state.viewers.size });
  }
}

function getLocalIP(): string {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of (nets[name] ?? [])) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

server.listen(PORT, () => {
  const ip = getLocalIP();
  console.log('\n✅ Church Translation Server (TypeScript)');
  console.log(`   Operator:  http://localhost:${PORT}`);
  console.log(`   Viewer:    http://${ip}:${PORT}/viewer`);
  console.log(`   Network:   http://${ip}:${PORT}\n`);
});
