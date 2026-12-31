import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Crown,
  Mic,
  MicOff,
  Moon,
  Phone,
  PhoneOff,
  Send,
  Sun,
  Trash2,
} from 'lucide-react';
import GodModePanel from './components/GodModePanel';
import {
  base64Pcm16ToFloat32,
  computeRmsLevel,
  downsampleToRate,
  float32ToBase64Pcm16,
  INPUT_SAMPLE_RATE,
  OUTPUT_SAMPLE_RATE,
  readAnalyserLevel,
} from './lib/audio';
import {
  DEFAULT_SYSTEM_INSTRUCTION,
  QUICK_VOICES,
  ThinkingMode,
  TranscriptEntry,
} from './types/voice';

type CallState = 'idle' | 'connecting' | 'connected';

const THEME_STORAGE_KEY = 'voice-chat-theme';
const GOD_MODE_STORAGE_KEY = 'voice-chat-god-config-v1';

interface StoredGodConfig {
  voice: string;
  thinkingLevel: ThinkingMode;
  systemInstruction: string;
}

function loadGodConfig(): StoredGodConfig {
  try {
    const raw = localStorage.getItem(GOD_MODE_STORAGE_KEY);
    if (!raw) {
      return {
        voice: 'Zephyr',
        thinkingLevel: 'MINIMAL',
        systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredGodConfig>;
    const validThinking = new Set<ThinkingMode>(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']);
    return {
      voice: typeof parsed.voice === 'string' && parsed.voice.trim() ? parsed.voice : 'Zephyr',
      thinkingLevel:
        parsed.thinkingLevel && validThinking.has(parsed.thinkingLevel)
          ? parsed.thinkingLevel
          : 'MINIMAL',
      systemInstruction:
        typeof parsed.systemInstruction === 'string' && parsed.systemInstruction.trim()
          ? parsed.systemInstruction
          : DEFAULT_SYSTEM_INSTRUCTION,
    };
  } catch {
    return {
      voice: 'Zephyr',
      thinkingLevel: 'MINIMAL',
      systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
    };
  }
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTimeNow(): string {
  try {
    return new Intl.DateTimeFormat('ar', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  } catch {
    return '';
  }
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const initialConfig = useRef<StoredGodConfig>(loadGodConfig());

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  const [voice, setVoice] = useState<string>(initialConfig.current.voice);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingMode>(
    initialConfig.current.thinkingLevel
  );
  const [systemInstruction, setSystemInstruction] = useState<string>(
    initialConfig.current.systemInstruction
  );
  const [isGodModeOpen, setIsGodModeOpen] = useState<boolean>(false);
  const [contextAppliedAt, setContextAppliedAt] = useState<number | null>(null);

  const [callState, setCallState] = useState<CallState>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [duration, setDuration] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [micMeter, setMicMeter] = useState(0);
  const [outMeter, setOutMeter] = useState(0);
  const [chunksReceived, setChunksReceived] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<TranscriptEntry[]>([]);
  const [draftText, setDraftText] = useState('');

  // Mutable refs for WebSocket, Web Audio, and stale-closure-free callbacks.
  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserScratchRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const isMutedRef = useRef(false);
  const micLevelRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeUserIdRef = useRef<string | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const closingIntentionallyRef = useRef(false);
  const lastMeterUpdateRef = useRef(0);

  // Sync Tailwind dark class and persist theme preference.
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage failures.
    }
  }, [isDark]);

  // Persist God Mode config locally.
  useEffect(() => {
    try {
      const payload: StoredGodConfig = { voice, thinkingLevel, systemInstruction };
      localStorage.setItem(GOD_MODE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage failures.
    }
  }, [voice, thinkingLevel, systemInstruction]);

  // Auto-scroll transcript as new text arrives.
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Source already stopped.
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    setIsSpeaking(false);
    setOutMeter(0);
  }, []);

  const stopAllResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    stopPlaybackQueue();

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Already disconnected.
      }
      processorRef.current = null;
    }

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Already disconnected.
      }
      sourceNodeRef.current = null;
    }

    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }

    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => undefined);
      inputCtxRef.current = null;
    }

    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => undefined);
      outputCtxRef.current = null;
    }

    analyserRef.current = null;
    analyserScratchRef.current = null;

    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close(1000, 'User ended call');
        } catch {
          // Already closed.
        }
      }
    }

    micLevelRef.current = 0;
    activeUserIdRef.current = null;
    activeAssistantIdRef.current = null;
    setAudioLevel(0);
    setMicMeter(0);
    setOutMeter(0);
    setIsSpeaking(false);
    setIsThinking(false);
    setDuration(0);
    setCallState('idle');
    setIsMuted(false);
    isMutedRef.current = false;
  }, [stopPlaybackQueue]);

  useEffect(() => {
    return () => {
      closingIntentionallyRef.current = true;
      stopAllResources();
    };
  }, [stopAllResources]);

  const appendTranscript = useCallback((role: 'user' | 'assistant', text: string) => {
    if (!text.trim() && text.length === 0) return;

    const activeRef = role === 'user' ? activeUserIdRef : activeAssistantIdRef;
    const otherRef = role === 'user' ? activeAssistantIdRef : activeUserIdRef;
    otherRef.current = null;

    setMessages((prev) => {
      const existingId = activeRef.current;
      if (existingId) {
        const idx = prev.findIndex((m) => m.id === existingId);
        if (idx !== -1) {
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            text: `${next[idx].text}${text}`,
          };
          return next;
        }
      }
      const id = createId(role);
      activeRef.current = id;
      return [
        ...prev,
        {
          id,
          role,
          text: text.trimStart(),
          time: formatTimeNow(),
        },
      ];
    });
  }, []);

  const scheduleAudioChunk = useCallback((base64Pcm: string) => {
    const outputCtx = outputCtxRef.current;
    const analyser = analyserRef.current;
    if (!outputCtx || !analyser) return;

    if (outputCtx.state === 'suspended') {
      void outputCtx.resume().catch(() => undefined);
    }

    const float32 = base64Pcm16ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const buffer = outputCtx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(float32, 0);

    const source = outputCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);

    const now = outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    setIsSpeaking(true);
    setChunksReceived((prev) => prev + 1);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setIsSpeaking(false);
        if (outputCtxRef.current && nextStartTimeRef.current < outputCtxRef.current.currentTime) {
          nextStartTimeRef.current = outputCtxRef.current.currentTime;
        }
      }
    };

    source.start(startAt);
  }, []);

  const startCall = useCallback(async () => {
    if (callState !== 'idle') return;
    setError(null);
    setChunksReceived(0);
    closingIntentionallyRef.current = false;
    setCallState('connecting');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('المتصفح لا يدعم الوصول إلى الميكروفون.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
      const outputCtx = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
      await Promise.all([
        inputCtx.resume().catch(() => undefined),
        outputCtx.resume().catch(() => undefined),
      ]);
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;

      const analyser = outputCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.connect(outputCtx.destination);
      analyserRef.current = analyser;
      analyserScratchRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/live?voice=${encodeURIComponent(voice)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            voice,
            thinkingLevel,
            systemInstruction,
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: {
          ready?: boolean;
          contextUpdated?: boolean;
          interactionStatus?: 'IN_PROGRESS' | 'IDLE';
          audio?: string;
          inputTranscript?: string;
          outputTranscript?: string;
          interrupted?: boolean;
          turnComplete?: boolean;
          error?: string;
        };
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.error) {
          setError(msg.error);
          closingIntentionallyRef.current = true;
          stopAllResources();
          return;
        }

        if (msg.contextUpdated) {
          setContextAppliedAt(Date.now());
        }

        if (msg.ready) {
          setCallState('connected');
          if (timerRef.current === null) {
            const startedAt = Date.now();
            timerRef.current = window.setInterval(() => {
              setDuration(Math.floor((Date.now() - startedAt) / 1000));
            }, 1000);
          }
        }

        if (msg.interactionStatus === 'IN_PROGRESS') {
          setIsThinking(true);
        } else if (msg.interactionStatus === 'IDLE') {
          setIsThinking(false);
        }

        if (msg.inputTranscript) {
          appendTranscript('user', msg.inputTranscript);
        }

        if (msg.outputTranscript) {
          appendTranscript('assistant', msg.outputTranscript);
        }

        if (msg.audio) {
          scheduleAudioChunk(msg.audio);
        }

        if (msg.interrupted) {
          stopPlaybackQueue();
          activeAssistantIdRef.current = null;
        }

        if (msg.turnComplete) {
          activeAssistantIdRef.current = null;
          activeUserIdRef.current = null;
        }
      };

      ws.onerror = () => {
        if (!closingIntentionallyRef.current) {
          setError('حدث خطأ في الاتصال بالخادم الصوتي. حاول مرة أخرى.');
        }
      };

      ws.onclose = () => {
        const wasIntentional = closingIntentionallyRef.current;
        stopAllResources();
        if (!wasIntentional) {
          setError((prev) => prev ?? 'انقطع الاتصال الصوتي.');
        }
      };

      const sourceNode = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;

      sourceNode.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);

      sourceNodeRef.current = sourceNode;
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        const activeWs = wsRef.current;
        if (isMutedRef.current) {
          micLevelRef.current = 0;
          return;
        }

        const raw = e.inputBuffer.getChannelData(0);
        const resampled = downsampleToRate(raw, inputCtx.sampleRate, INPUT_SAMPLE_RATE);
        micLevelRef.current = computeRmsLevel(resampled);

        if (activeWs && activeWs.readyState === WebSocket.OPEN) {
          const base64 = float32ToBase64Pcm16(resampled);
          activeWs.send(JSON.stringify({ audio: base64 }));
        }
      };

      let smoothed = 0;
      const tick = (now: number) => {
        let outLevel = 0;
        if (analyserRef.current && analyserScratchRef.current) {
          outLevel = readAnalyserLevel(analyserRef.current, analyserScratchRef.current);
        }
        const currentMic = isMutedRef.current ? 0 : micLevelRef.current;
        const target = Math.max(outLevel, currentMic);
        smoothed += (target - smoothed) * 0.28;
        setAudioLevel(smoothed < 0.01 ? 0 : smoothed);

        if (now - lastMeterUpdateRef.current > 90) {
          lastMeterUpdateRef.current = now;
          setMicMeter(currentMic);
          setOutMeter(outLevel);
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      closingIntentionallyRef.current = true;
      stopAllResources();
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setError('يرجى السماح للموقع باستخدام الميكروفون ثم المحاولة مجدداً.');
      } else if (err instanceof DOMException && err.name === 'NotFoundError') {
        setError('لم يتم العثور على ميكروفون متصل بهذا الجهاز.');
      } else {
        setError(err instanceof Error ? err.message : 'تعذّر بدء المحادثة الصوتية.');
      }
    }
  }, [
    appendTranscript,
    callState,
    scheduleAudioChunk,
    stopAllResources,
    stopPlaybackQueue,
    systemInstruction,
    thinkingLevel,
    voice,
  ]);

  const endCall = useCallback(() => {
    closingIntentionallyRef.current = true;
    stopAllResources();
  }, [stopAllResources]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (next) {
        micLevelRef.current = 0;
      }
      return next;
    });
  }, []);

  const handleApplyContextLive = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'contextUpdate',
        systemInstruction,
      })
    );
  }, [systemInstruction]);

  const handleResetDefaults = useCallback(() => {
    setVoice('Zephyr');
    setThinkingLevel('MINIMAL');
    setSystemInstruction(DEFAULT_SYSTEM_INSTRUCTION);
  }, []);

  const handleSendText = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const text = draftText.trim();
      if (!text) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setError('ابدأ المكالمة أولاً لإرسال رسالة مباشرة.');
        return;
      }
      activeUserIdRef.current = null;
      activeAssistantIdRef.current = null;
      setMessages((prev) => [
        ...prev,
        {
          id: createId('user'),
          role: 'user',
          text,
          time: formatTimeNow(),
        },
      ]);
      ws.send(JSON.stringify({ text }));
      setDraftText('');
      setError(null);
    },
    [draftText]
  );

  const handleClearMessages = useCallback(() => {
    setMessages([]);
    activeUserIdRef.current = null;
    activeAssistantIdRef.current = null;
  }, []);

  const statusLabel = (() => {
    if (callState === 'connecting') return 'جاري الاتصال…';
    if (callState === 'connected') {
      if (isSpeaking) return 'جاري الرد…';
      if (isThinking) return 'يفكّر بعمق…';
      if (isMuted) return 'الميكروفون مكتوم';
      return 'أستمع إليك، تكلّم الآن';
    }
    return 'اضغط للبدء وتحدّث مباشرة';
  })();

  const outerScale = 1 + audioLevel * 0.28;
  const middleScale = 1 + audioLevel * 0.16;
  const innerScale = callState === 'connected' ? 1 + audioLevel * 0.06 : 1;

  const isCustomVoice = !QUICK_VOICES.some((v) => v.id === voice);

  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F5F2] text-[#1A1816] dark:bg-[#141312] dark:text-[#F2EFEA] transition-colors duration-200">
      {/* Compact single-row top bar */}
      <header className="w-full border-b border-[#E5E2DC] dark:border-[#2A2724]">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="font-display text-lg font-semibold tracking-tight text-[#1A1816] dark:text-[#F2EFEA] whitespace-nowrap shrink-0"
          >
            دردشة صوتية
          </a>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsGodModeOpen((prev) => !prev)}
              aria-expanded={isGodModeOpen}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#7A2E4D] hover:bg-[#66253F] dark:bg-[#B25478] dark:hover:bg-[#9D4667] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A2E4D] dark:focus-visible:outline-[#C66B8E] cursor-pointer"
            >
              <Crown className="w-3.5 h-3.5" />
              God Mode
            </button>

            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={isDark ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
              className="w-10 h-10 rounded-full flex items-center justify-center border border-[#E2DFD9] dark:border-[#312D29] text-[#4E4943] dark:text-[#C8C2B9] hover:bg-[#ECE9E3] dark:hover:bg-[#24211F] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A2E4D] dark:focus-visible:outline-[#C66B8E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main workspace: calm voice stage + live transcript */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-5 sm:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-10 lg:gap-12 items-stretch">
        {/* Voice Stage (Focal Anchor) */}
        <section
          aria-label="منصة المحادثة الصوتية"
          className="flex flex-col items-center justify-center text-center py-4 lg:py-8 lg:pe-8 lg:border-e border-[#E5E2DC] dark:border-[#2A2724]"
        >
          <div className="max-w-sm">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-balance text-[#1A1816] dark:text-[#F2EFEA]">
              تحدّث بحرية، وبصوتٍ واضح
            </h1>
            <p className="mt-2.5 text-sm sm:text-[15px] leading-relaxed text-[#645E56] dark:text-[#A9A299]">
              تحكم كامل بالصوت والشخصية ومستوى التفكير عبر لوحة God Mode.
            </p>
          </div>

          {/* Reactive circular voice orb */}
          <div className="relative my-10 sm:my-12 w-56 h-56 flex items-center justify-center">
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-[#7A2E4D]/10 dark:bg-[#C66B8E]/15 transition-transform duration-100 ease-out"
              style={{
                transform: `scale(${outerScale})`,
                opacity: callState === 'connected' ? 0.55 + audioLevel * 0.45 : 0.35,
              }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-6 rounded-full bg-[#7A2E4D]/16 dark:bg-[#C66B8E]/22 transition-transform duration-100 ease-out"
              style={{
                transform: `scale(${middleScale})`,
                opacity: callState === 'connected' ? 0.65 + audioLevel * 0.35 : 0.4,
              }}
            />
            <button
              type="button"
              onClick={callState === 'idle' ? startCall : endCall}
              aria-label={callState === 'idle' ? 'بدء المكالمة الصوتية' : 'إنهاء المكالمة الصوتية'}
              style={{ transform: `scale(${innerScale})` }}
              className={`relative z-10 w-32 h-32 rounded-full flex items-center justify-center transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7A2E4D] dark:focus-visible:outline-[#C66B8E] cursor-pointer ${
                callState === 'connected'
                  ? 'bg-[#7A2E4D] dark:bg-[#B25478] text-white shadow-lg'
                  : callState === 'connecting'
                    ? 'bg-[#944D69] dark:bg-[#8E4A65] text-white'
                    : 'bg-[#FFFFFF] dark:bg-[#1F1D1B] text-[#7A2E4D] dark:text-[#DF8EAD] border border-[#DFDBD3] dark:border-[#34302C] hover:border-[#7A2E4D]/50 dark:hover:border-[#C66B8E]/60 shadow-sm'
              }`}
            >
              {callState === 'idle' ? (
                <Mic className="w-11 h-11" strokeWidth={1.75} />
              ) : isMuted && !isSpeaking ? (
                <MicOff className="w-11 h-11" strokeWidth={1.75} />
              ) : (
                <Mic className="w-11 h-11" strokeWidth={1.75} />
              )}
            </button>
          </div>

          {/* Live status text + duration */}
          <div className="min-h-[3.25rem] flex flex-col items-center justify-center gap-1">
            <p className="text-[15px] font-medium text-[#2C2824] dark:text-[#E9E4DC]">
              {statusLabel}
            </p>
            {callState === 'connected' && (
              <p className="text-xs text-[#6B645C] dark:text-[#9E978E] tabular-nums">
                مدة المكالمة · {formatDuration(duration)}
              </p>
            )}
          </div>

          {/* Primary call & mute controls */}
          <div className="mt-6 flex items-center justify-center gap-3">
            {callState === 'idle' ? (
              <button
                type="button"
                onClick={startCall}
                className="inline-flex items-center gap-2.5 px-7 py-3 rounded-full bg-[#7A2E4D] hover:bg-[#66253F] dark:bg-[#B25478] dark:hover:bg-[#9D4667] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A2E4D] dark:focus-visible:outline-[#C66B8E] cursor-pointer"
              >
                <Phone className="w-4 h-4" />
                ابدأ المكالمة
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleMute}
                  disabled={callState !== 'connected'}
                  aria-pressed={isMuted}
                  className={`inline-flex items-center gap-2 px-5 py-3 rounded-full border text-sm font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A2E4D] cursor-pointer ${
                    isMuted
                      ? 'bg-[#ECE6E8] dark:bg-[#2F2327] border-[#7A2E4D]/40 dark:border-[#C66B8E]/40 text-[#7A2E4D] dark:text-[#E6A2BC]'
                      : 'bg-white dark:bg-[#1F1D1B] border-[#DDD8D0] dark:border-[#34302C] text-[#2C2824] dark:text-[#E9E4DC] hover:bg-[#F0EDE7] dark:hover:bg-[#272421]'
                  }`}
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  {isMuted ? 'إلغاء الكتم' : 'كتم'}
                </button>

                <button
                  type="button"
                  onClick={endCall}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#A83232] hover:bg-[#8E2828] dark:bg-[#C04646] dark:hover:bg-[#A63939] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A83232] cursor-pointer"
                >
                  <PhoneOff className="w-4 h-4" />
                  إنهاء
                </button>
              </>
            )}
          </div>

          {/* Voice selector segmented control */}
          <div className="mt-8 flex flex-col items-center gap-2">
            <div
              role="group"
              aria-label="اختيار نبرة الصوت"
              className="inline-flex items-center gap-1 p-1 rounded-full bg-[#EAE7E1] dark:bg-[#22201E]"
            >
              {QUICK_VOICES.map((option) => {
                const active = voice === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setVoice(option.id)}
                    className={`px-4 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#7A2E4D] cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-[#322E2B] text-[#1A1816] dark:text-[#F2EFEA] shadow-sm'
                        : 'text-[#5F5952] dark:text-[#A69E95] hover:text-[#1A1816] dark:hover:text-[#F2EFEA]'
                    }`}
                  >
                    {option.displayName}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#736C64] dark:text-[#8E867E]">
              {isCustomVoice ? `صوت مخصّص: ${voice} · ` : ''}
              {callState === 'idle'
                ? 'نبرة الصوت للمحادثة القادمة'
                : 'التغيير يطبّق عند بدء مكالمة جديدة'}
            </p>
          </div>

          {/* Accessible error notice */}
          {error && (
            <div
              role="alert"
              className="mt-6 max-w-sm w-full px-4 py-3 rounded-xl bg-[#FBF0F0] dark:bg-[#2C1B1B] border border-[#E5C1C1] dark:border-[#5D3232] text-[#8A2424] dark:text-[#F3B0B0] text-sm flex items-start gap-2.5 text-start"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </section>

        {/* Live Transcript Column */}
        <section
          aria-label="نص المحادثة المباشر"
          className="flex flex-col min-h-[20rem] lg:min-h-0 lg:max-h-[calc(100dvh-10rem)]"
        >
          <div className="pb-3 border-b border-[#E5E2DC] dark:border-[#2A2724] flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-[#1A1816] dark:text-[#F2EFEA] whitespace-nowrap shrink-0">
              نص المحادثة
            </h2>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearMessages}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#665F57] dark:text-[#A39B92] hover:text-[#1A1816] dark:hover:text-[#F2EFEA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                مسح
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto py-4 space-y-5">
            {messages.length === 0 ? (
              <div className="h-full min-h-[12rem] flex flex-col items-center justify-center text-center px-6">
                <p className="text-sm text-[#6B645C] dark:text-[#9E978E] leading-relaxed max-w-xs">
                  سيظهر هنا نص ما تقوله والردود المباشرة أثناء المكالمة بشكل فوري.
                </p>
              </div>
            ) : (
              messages.map((entry) => (
                <article
                  key={entry.id}
                  className="pb-4 border-b border-[#EBE8E2] dark:border-[#24211E] last:border-b-0 last:pb-0"
                >
                  <div className="flex items-center gap-2 text-xs text-[#6E675F] dark:text-[#9B938A] mb-1.5">
                    <span
                      className={
                        entry.role === 'assistant'
                          ? 'font-semibold text-[#7A2E4D] dark:text-[#DC8CAE]'
                          : 'font-semibold text-[#1A1816] dark:text-[#F2EFEA]'
                      }
                    >
                      {entry.role === 'assistant' ? 'المساعد' : 'أنت'}
                    </span>
                    {entry.time && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{entry.time}</span>
                      </>
                    )}
                  </div>
                  <p className="text-[15px] leading-[1.75] text-[#24201D] dark:text-[#EAE5DD] whitespace-pre-wrap">
                    {entry.text}
                  </p>
                </article>
              ))
            )}
            <div ref={transcriptEndRef} />
          </div>

          {/* Optional inline text message bar during active call */}
          <form
            onSubmit={handleSendText}
            className="pt-4 mt-auto border-t border-[#E5E2DC] dark:border-[#2A2724] flex items-center gap-2"
          >
            <input
              type="text"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              disabled={callState !== 'connected'}
              placeholder={
                callState === 'connected'
                  ? 'أو اكتب رسالة قصيرة…'
                  : 'تتوفر الكتابة أثناء المكالمة'
              }
              className="flex-1 min-w-0 px-4 py-2.5 rounded-full bg-white dark:bg-[#1E1C1A] border border-[#DFDBD3] dark:border-[#322E2A] text-sm text-[#1A1816] dark:text-[#F2EFEA] placeholder:text-[#827A72] dark:placeholder:text-[#78716A] disabled:opacity-60 focus:outline-none focus:border-[#7A2E4D] dark:focus:border-[#C66B8E] transition-colors"
            />
            <button
              type="submit"
              disabled={callState !== 'connected' || !draftText.trim()}
              aria-label="إرسال الرسالة"
              className="w-10 h-10 rounded-full flex items-center justify-center bg-[#7A2E4D] dark:bg-[#B25478] text-white disabled:opacity-40 hover:bg-[#66253F] dark:hover:bg-[#9D4667] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A2E4D] cursor-pointer"
            >
              <Send className="w-4 h-4 -scale-x-100" />
            </button>
          </form>
        </section>
      </main>

      {/* God Mode Control Drawer */}
      <GodModePanel
        open={isGodModeOpen}
        onClose={() => setIsGodModeOpen(false)}
        callState={callState}
        isSpeaking={isSpeaking}
        voice={voice}
        onVoiceChange={setVoice}
        thinkingLevel={thinkingLevel}
        onThinkingChange={setThinkingLevel}
        systemInstruction={systemInstruction}
        onSystemInstructionChange={setSystemInstruction}
        onApplyContextLive={handleApplyContextLive}
        contextAppliedAt={contextAppliedAt}
        onInterruptPlayback={stopPlaybackQueue}
        onResetDefaults={handleResetDefaults}
        micLevel={micMeter}
        outLevel={outMeter}
        chunksReceived={chunksReceived}
        messages={messages}
      />
    </div>
  );
}
