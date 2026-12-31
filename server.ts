import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GoogleGenAI,
  InteractionStatus,
  LiveServerMessage,
  Modality,
  ThinkingLevel,
} from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);

const VOICE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGE_BYTES = 256 * 1024;
const MAX_TEXT_LENGTH = 2000;
const MAX_SYSTEM_PROMPT_LENGTH = 4000;

const ALLOWED_THINKING_LEVELS: Record<string, ThinkingLevel> = {
  MINIMAL: ThinkingLevel.MINIMAL,
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
};

const DEFAULT_SYSTEM_INSTRUCTION = [
  'أنت صديق محادثة صوتية ودود وطبيعي تتحدث باللغة العربية الفصحى السلسة والبسيطة (أو تساير لهجة المستخدم إن تحدث بالعامية).',
  'أجب باختصار ووضوح وبأسلوب حواري طبيعي مناسب للحديث الصوتي، وتجنّب القوائم الطويلة أو الرموز والماركداون.',
  'كن مستمعاً جيداً، وداعماً، ولطيفاً في كل رد.',
].join(' ');

const FALLBACK_VOICES = [
  { id: 'Zephyr', displayName: 'Zephyr', description: 'هادئ وناعم', gender: '', accent: '', languageCode: '' },
  { id: 'Kore', displayName: 'Kore', description: 'دافئ وواضح', gender: '', accent: '', languageCode: '' },
  { id: 'Puck', displayName: 'Puck', description: 'حيوي ومباشر', gender: '', accent: '', languageCode: '' },
  { id: 'Charon', displayName: 'Charon', description: 'عميق ومتزن', gender: '', accent: '', languageCode: '' },
  { id: 'Fenrir', displayName: 'Fenrir', description: 'قوي وواثق', gender: '', accent: '', languageCode: '' },
  { id: 'Aoede', displayName: 'Aoede', description: 'سلس وإبداعي', gender: '', accent: '', languageCode: '' },
  { id: 'Leda', displayName: 'Leda', description: 'لطيف ومريح', gender: '', accent: '', languageCode: '' },
  { id: 'Orus', displayName: 'Orus', description: 'رصين ومهني', gender: '', accent: '', languageCode: '' },
];

const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const voicesCache = new Map<string, { expiresAt: number; voices: typeof FALLBACK_VOICES }>();
const VOICES_CACHE_TTL_MS = 5 * 60 * 1000;

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function sanitizeVoiceId(raw: unknown): string {
  if (typeof raw === 'string' && VOICE_ID_RE.test(raw.trim())) {
    return raw.trim();
  }
  return 'Zephyr';
}

function sanitizeSystemPrompt(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().slice(0, MAX_SYSTEM_PROMPT_LENGTH);
    if (trimmed.length > 0) return trimmed;
  }
  return DEFAULT_SYSTEM_INSTRUCTION;
}

function sanitizeThinkingKey(raw: unknown): keyof typeof ALLOWED_THINKING_LEVELS {
  if (typeof raw === 'string') {
    const upper = raw.toUpperCase();
    if (upper in ALLOWED_THINKING_LEVELS) {
      return upper;
    }
  }
  return 'MINIMAL';
}

async function start() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, configured: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.get('/api/voices', async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 60) : '';
    const cacheKey = search.toLowerCase();
    const cached = voicesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ voices: cached.voices, source: 'cache' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.json({ voices: FALLBACK_VOICES, source: 'fallback' });
      return;
    }

    try {
      const result = await liveAi.voices.list({
        type: ['prebuilt'],
        page_size: 40,
        ...(search ? { search } : {}),
      });
      const list = (result.voices ?? []).map((v) => ({
        id: v.id || '',
        displayName: v.display_name || v.id || '',
        description: v.description || '',
        gender: v.gender || '',
        accent: v.accent || '',
        languageCode: v.language_code || '',
      })).filter((v) => VOICE_ID_RE.test(v.id));

      const finalVoices = list.length > 0 ? list : FALLBACK_VOICES;
      voicesCache.set(cacheKey, {
        expiresAt: Date.now() + VOICES_CACHE_TTL_MS,
        voices: finalVoices,
      });
      res.json({ voices: finalVoices, source: list.length > 0 ? 'live' : 'fallback' });
    } catch (err) {
      console.error('Failed to list voices:', err);
      res.json({ voices: FALLBACK_VOICES, source: 'fallback' });
    }
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/live',
    maxPayload: MAX_MESSAGE_BYTES,
  });

  wss.on('connection', (clientWs, req) => {
    if (!process.env.GEMINI_API_KEY) {
      sendJson(clientWs, {
        error: 'خدمة الصوت غير مهيأة حالياً على الخادم.',
      });
      clientWs.close(1011, 'Missing API key');
      return;
    }

    const reqUrl = new URL(req.url || '/live', `http://localhost:${PORT}`);
    const fallbackVoice = sanitizeVoiceId(reqUrl.searchParams.get('voice'));

    let closed = false;
    let started = false;
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let sessionPromise: Promise<Awaited<ReturnType<typeof liveAi.live.connect>> | null> | null = null;

    const cleanupSession = () => {
      if (closed) return;
      closed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Session already closed.
        }
        liveSession = null;
      }
    };

    const connectLiveSession = (opts: {
      voiceName: string;
      thinkingKey: keyof typeof ALLOWED_THINKING_LEVELS;
      systemInstruction: string;
    }) => {
      if (started || closed) return;
      started = true;

      const useDeepThinking = opts.thinkingKey !== 'MINIMAL';
      sessionPromise = liveAi.live
        .connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: opts.voiceName },
              },
            },
            ...(useDeepThinking
              ? {
                  thinkingConfig: {
                    thinkingLevel: ALLOWED_THINKING_LEVELS[opts.thinkingKey],
                  },
                }
              : {}),
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: opts.systemInstruction,
          },
          callbacks: {
            onopen: () => {
              sendJson(clientWs, {
                ready: true,
                voice: opts.voiceName,
                thinkingLevel: opts.thinkingKey,
              });
            },
            onmessage: (message: LiveServerMessage) => {
              if (closed) return;
              const content = message.serverContent;

              if (content?.inputTranscription?.text) {
                sendJson(clientWs, {
                  inputTranscript: content.inputTranscription.text,
                });
              }

              if (content?.outputTranscription?.text) {
                sendJson(clientWs, {
                  outputTranscript: content.outputTranscription.text,
                });
              }

              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson(clientWs, { audio: part.inlineData.data });
                }
              }

              const status = content?.interactionStatus;
              if (status === InteractionStatus.IN_PROGRESS) {
                sendJson(clientWs, { interactionStatus: 'IN_PROGRESS' });
              } else if (status === InteractionStatus.IDLE) {
                sendJson(clientWs, { interactionStatus: 'IDLE' });
              }

              if (content?.interrupted) {
                sendJson(clientWs, { interrupted: true });
              }

              if (content?.turnComplete) {
                sendJson(clientWs, { turnComplete: true });
              }
            },
            onerror: (err: unknown) => {
              if (closed) return;
              console.error('Live API session error:', err);
              sendJson(clientWs, {
                error: 'تعذّر إكمال الاتصال الصوتي. حاول البدء من جديد.',
              });
            },
            onclose: () => {
              if (closed) return;
              closed = true;
              liveSession = null;
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.close(1000, 'Live session closed');
              }
            },
          },
        })
        .then((session) => {
          if (closed) {
            try {
              session.close();
            } catch {
              // Already closed.
            }
            return null;
          }
          liveSession = session;
          return session;
        })
        .catch((err: unknown) => {
          console.error('Failed to connect to Live API:', err);
          if (!closed) {
            sendJson(clientWs, {
              error: 'تعذّر فتح جلسة الدردشة الصوتية الآن. يرجى المحاولة بعد قليل.',
            });
            cleanupSession();
            clientWs.close(1011, 'Live connection failed');
          }
          return null;
        });
    };

    clientWs.on('message', (rawData) => {
      if (closed) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      if (!parsed || typeof parsed !== 'object') return;
      const msg = parsed as {
        type?: unknown;
        voice?: unknown;
        thinkingLevel?: unknown;
        systemInstruction?: unknown;
        audio?: unknown;
        text?: unknown;
      };

      if (msg.type === 'start') {
        connectLiveSession({
          voiceName: sanitizeVoiceId(msg.voice ?? fallbackVoice),
          thinkingKey: sanitizeThinkingKey(msg.thinkingLevel),
          systemInstruction: sanitizeSystemPrompt(msg.systemInstruction),
        });
        return;
      }

      if (msg.type === 'contextUpdate') {
        const nextInstruction = sanitizeSystemPrompt(msg.systemInstruction);
        if (!sessionPromise) return;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          try {
            session.sendContextUpdate({ systemInstruction: nextInstruction });
            sendJson(clientWs, { contextUpdated: true });
          } catch (err) {
            console.error('Error updating live context:', err);
            sendJson(clientWs, { error: 'تعذّر تحديث التعليمات أثناء المكالمة.' });
          }
        });
        return;
      }

      // Backwards-compatible fallback: start with defaults if audio/text arrives directly.
      if (!started) {
        connectLiveSession({
          voiceName: fallbackVoice,
          thinkingKey: 'MINIMAL',
          systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
        });
      }

      if (typeof msg.audio === 'string' && msg.audio.length > 0 && sessionPromise) {
        const audioData = msg.audio;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          try {
            session.sendRealtimeInput({
              audio: { data: audioData, mimeType: 'audio/pcm;rate=16000' },
            });
          } catch (err) {
            console.error('Error forwarding audio chunk:', err);
          }
        });
      } else if (typeof msg.text === 'string' && sessionPromise) {
        const text = msg.text.trim().slice(0, MAX_TEXT_LENGTH);
        if (!text) return;
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          try {
            session.sendRealtimeInput({ text });
          } catch (err) {
            console.error('Error forwarding text message:', err);
          }
        });
      }
    });

    clientWs.on('close', cleanupSession);
    clientWs.on('error', cleanupSession);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

void start();
