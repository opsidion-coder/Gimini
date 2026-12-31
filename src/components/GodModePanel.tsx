import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  VolumeX,
  X,
} from 'lucide-react';
import {
  PERSONA_PRESETS,
  THINKING_OPTIONS,
  ThinkingMode,
  TranscriptEntry,
  VoiceOption,
} from '../types/voice';

interface GodModePanelProps {
  open: boolean;
  onClose: () => void;
  callState: 'idle' | 'connecting' | 'connected';
  isSpeaking: boolean;
  voice: string;
  onVoiceChange: (voiceId: string) => void;
  thinkingLevel: ThinkingMode;
  onThinkingChange: (mode: ThinkingMode) => void;
  systemInstruction: string;
  onSystemInstructionChange: (value: string) => void;
  onApplyContextLive: () => void;
  contextAppliedAt: number | null;
  onInterruptPlayback: () => void;
  onResetDefaults: () => void;
  micLevel: number;
  outLevel: number;
  chunksReceived: number;
  messages: TranscriptEntry[];
}

export default function GodModePanel({
  open,
  onClose,
  callState,
  isSpeaking,
  voice,
  onVoiceChange,
  thinkingLevel,
  onThinkingChange,
  systemInstruction,
  onSystemInstructionChange,
  onApplyContextLive,
  contextAppliedAt,
  onInterruptPlayback,
  onResetDefaults,
  micLevel,
  outLevel,
  chunksReceived,
  messages,
}: GodModePanelProps) {
  const [libraryVoices, setLibraryVoices] = useState<VoiceOption[]>([]);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showLiveToast, setShowLiveToast] = useState(false);

  useEffect(() => {
    if (!contextAppliedAt) return;
    setShowLiveToast(true);
    const id = window.setTimeout(() => setShowLiveToast(false), 2600);
    return () => window.clearTimeout(id);
  }, [contextAppliedAt]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const fetchVoices = async (query: string) => {
    setLoadingVoices(true);
    try {
      const qs = query.trim() ? `?search=${encodeURIComponent(query.trim())}` : '';
      const res = await fetch(`/api/voices${qs}`);
      const data = (await res.json()) as { voices?: VoiceOption[] };
      if (Array.isArray(data.voices)) {
        setLibraryVoices(data.voices);
      }
    } catch {
      // Keep current list on transient error.
    } finally {
      setLoadingVoices(false);
    }
  };

  useEffect(() => {
    if (open && libraryVoices.length === 0) {
      void fetchVoices('');
    }
  }, [open, libraryVoices.length]);

  const handleCopyTranscript = async () => {
    if (messages.length === 0) return;
    const text = messages
      .map((m) => `${m.role === 'assistant' ? 'المساعد' : 'أنت'} (${m.time}):\n${m.text}`)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted frames.
    }
  };

  const handleExport = (format: 'txt' | 'json') => {
    if (messages.length === 0) return;
    const content =
      format === 'json'
        ? JSON.stringify(
            { exportedAt: new Date().toISOString(), voice, thinkingLevel, messages },
            null,
            2
          )
        : messages
            .map((m) => `[${m.time}] ${m.role === 'assistant' ? 'المساعد' : 'أنت'}: ${m.text}`)
            .join('\n\n');
    const mime = format === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voice-chat-${Date.now()}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeThinkingHint =
    THINKING_OPTIONS.find((t) => t.id === thinkingLevel)?.hint ?? '';

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="لوحة التحكم الكامل — God Mode"
    >
      {/* Subtle scrim */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/30 dark:bg-black/55 transition-opacity"
      />

      {/* Slide-over drawer */}
      <aside className="relative z-10 w-full max-w-md h-full bg-[#FFFFFF] dark:bg-[#191716] border-s border-[#E4E0D9] dark:border-[#2C2825] flex flex-col shadow-xl">
        {/* Drawer header */}
        <div className="px-6 h-16 border-b border-[#E5E2DC] dark:border-[#2A2724] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#1A1816] dark:text-[#F2EFEA] truncate">
              God Mode
            </h2>
            <p className="text-xs text-[#6D665E] dark:text-[#9D958C] truncate">
              تحكم كامل في الصوت والشخصية والذكاء
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onResetDefaults}
              title="إعادة الضبط الافتراضي"
              aria-label="إعادة الضبط الافتراضي"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#5F5952] dark:text-[#A9A197] hover:bg-[#F2EFEA] dark:hover:bg-[#262320] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق اللوحة"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#5F5952] dark:text-[#A9A197] hover:bg-[#F2EFEA] dark:hover:bg-[#262320] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-8">
          {/* 1. Live session stats & quick actions */}
          <section className="space-y-4 pb-6 border-b border-[#ECE8E2] dark:border-[#272421]">
            <h3 className="text-sm font-semibold text-[#1A1816] dark:text-[#F2EFEA]">
              مؤشرات الجلسة وإجراءات سريعة
            </h3>
            <div className="grid grid-cols-4 gap-3 text-center">
              <div>
                <p className="text-[11px] text-[#736C64] dark:text-[#999188]">المايك</p>
                <p className="mt-1 text-base font-semibold text-[#1A1816] dark:text-[#F2EFEA] tabular-nums">
                  {Math.round(micLevel * 100)}%
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#736C64] dark:text-[#999188]">الرد</p>
                <p className="mt-1 text-base font-semibold text-[#1A1816] dark:text-[#F2EFEA] tabular-nums">
                  {Math.round(outLevel * 100)}%
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#736C64] dark:text-[#999188]">الرسائل</p>
                <p className="mt-1 text-base font-semibold text-[#1A1816] dark:text-[#F2EFEA] tabular-nums">
                  {messages.length}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#736C64] dark:text-[#999188]">المقاطع</p>
                <p className="mt-1 text-base font-semibold text-[#1A1816] dark:text-[#F2EFEA] tabular-nums">
                  {chunksReceived}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onInterruptPlayback}
                disabled={!isSpeaking}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DDD8D0] dark:border-[#34302C] text-xs font-medium text-[#2C2824] dark:text-[#E9E4DC] hover:bg-[#F4F1EC] dark:hover:bg-[#25221F] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <VolumeX className="w-3.5 h-3.5" />
                إسكات الرد فوراً
              </button>

              <button
                type="button"
                onClick={handleCopyTranscript}
                disabled={messages.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DDD8D0] dark:border-[#34302C] text-xs font-medium text-[#2C2824] dark:text-[#E9E4DC] hover:bg-[#F4F1EC] dark:hover:bg-[#25221F] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#7A2E4D] dark:text-[#DC8CAE]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'تم النسخ' : 'نسخ النص'}
              </button>

              <button
                type="button"
                onClick={() => handleExport('txt')}
                disabled={messages.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DDD8D0] dark:border-[#34302C] text-xs font-medium text-[#2C2824] dark:text-[#E9E4DC] hover:bg-[#F4F1EC] dark:hover:bg-[#25221F] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                TXT
              </button>

              <button
                type="button"
                onClick={() => handleExport('json')}
                disabled={messages.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DDD8D0] dark:border-[#34302C] text-xs font-medium text-[#2C2824] dark:text-[#E9E4DC] hover:bg-[#F4F1EC] dark:hover:bg-[#25221F] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                JSON
              </button>
            </div>
          </section>

          {/* 2. System prompt / Persona control */}
          <section className="space-y-3 pb-6 border-b border-[#ECE8E2] dark:border-[#272421]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#1A1816] dark:text-[#F2EFEA]">
                شخصية المساعد والتعليمات
              </h3>
              <span className="text-xs text-[#736C64] dark:text-[#968E85] tabular-nums">
                {systemInstruction.length}/4000
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PERSONA_PRESETS.map((preset) => {
                const isActive = systemInstruction.trim() === preset.prompt.trim();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSystemInstructionChange(preset.prompt)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-[#7A2E4D] dark:bg-[#B25478] text-white'
                        : 'bg-[#F3F0EA] dark:bg-[#252220] text-[#4E4842] dark:text-[#C5BEB5] hover:bg-[#E8E3DC] dark:hover:bg-[#2E2A27]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <textarea
              value={systemInstruction}
              onChange={(e) => onSystemInstructionChange(e.target.value.slice(0, 4000))}
              rows={4}
              placeholder="اكتب أي شخصية أو قواعد تريد من المساعد الالتزام بها…"
              className="w-full p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#141312] border border-[#DFDBD3] dark:border-[#322E2A] text-sm leading-relaxed text-[#1A1816] dark:text-[#F2EFEA] placeholder:text-[#888078] focus:outline-none focus:border-[#7A2E4D] dark:focus:border-[#C66B8E] resize-y"
            />

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onApplyContextLive}
                disabled={callState !== 'connected'}
                className="px-4 py-2 rounded-lg bg-[#7A2E4D] hover:bg-[#66253F] dark:bg-[#B25478] dark:hover:bg-[#9D4667] text-white text-xs font-medium disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                تطبيق مباشر أثناء المكالمة
              </button>
              <p className="text-xs text-[#6B645C] dark:text-[#9E978E]">
                {showLiveToast
                  ? 'تم التحديث مباشرة'
                  : callState === 'connected'
                    ? 'يُعدّل الشخصية فوراً دون قطع الصوت'
                    : 'يُطبّق تلقائياً عند بدء المكالمة'}
              </p>
            </div>
          </section>

          {/* 3. Thinking mode */}
          <section className="space-y-3 pb-6 border-b border-[#ECE8E2] dark:border-[#272421]">
            <h3 className="text-sm font-semibold text-[#1A1816] dark:text-[#F2EFEA]">
              مستوى التفكير
            </h3>
            <div
              role="group"
              aria-label="مستوى التفكير"
              className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F0EDE7] dark:bg-[#23201E]"
            >
              {THINKING_OPTIONS.map((opt) => {
                const active = thinkingLevel === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onThinkingChange(opt.id)}
                    className={`py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-[#332F2C] text-[#1A1816] dark:text-[#F2EFEA] shadow-sm'
                        : 'text-[#5F5952] dark:text-[#A69E95] hover:text-[#1A1816] dark:hover:text-[#F2EFEA]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#6D665E] dark:text-[#9D958C]">
              {activeThinkingHint}
              {callState !== 'idle' ? ' · يُفعّل في المكالمة القادمة' : ''}
            </p>
          </section>

          {/* 4. Extended live voice library */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#1A1816] dark:text-[#F2EFEA]">
                مكتبة الأصوات الكاملة
              </h3>
              <span className="text-xs text-[#736C64] dark:text-[#968E85]">
                المختار: {voice}
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void fetchVoices(voiceSearch);
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute start-3 top-1/2 -translate-y-1/2 text-[#7C756D]" />
                <input
                  type="text"
                  value={voiceSearch}
                  onChange={(e) => setVoiceSearch(e.target.value)}
                  placeholder="ابحث (مثال: warm, deep, ar)…"
                  className="w-full ps-8 pe-3 py-2 rounded-lg bg-[#FAF9F6] dark:bg-[#141312] border border-[#DFDBD3] dark:border-[#322E2A] text-xs text-[#1A1816] dark:text-[#F2EFEA] placeholder:text-[#888078] focus:outline-none focus:border-[#7A2E4D] dark:focus:border-[#C66B8E]"
                />
              </div>
              <button
                type="submit"
                disabled={loadingVoices}
                aria-label="تحديث قائمة الأصوات"
                className="px-3 py-2 rounded-lg border border-[#DDD8D0] dark:border-[#34302C] text-xs font-medium text-[#2C2824] dark:text-[#E9E4DC] hover:bg-[#F4F1EC] dark:hover:bg-[#25221F] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingVoices ? 'animate-spin' : ''}`} />
                بحث
              </button>
            </form>

            <div className="divide-y divide-[#ECE8E2] dark:divide-[#272421] max-h-64 overflow-y-auto">
              {libraryVoices.length === 0 && !loadingVoices ? (
                <p className="py-4 text-xs text-[#736C64] dark:text-[#968E85] text-center">
                  لم يتم العثور على أصوات مطابقة.
                </p>
              ) : (
                libraryVoices.map((item) => {
                  const selected = voice === item.id;
                  const meta = [item.gender, item.accent, item.languageCode]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onVoiceChange(item.id)}
                      className={`w-full py-2.5 px-2 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#F4ECEF] dark:bg-[#2D2025] rounded-lg'
                          : 'hover:bg-[#F7F5F1] dark:hover:bg-[#22201D]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#1A1816] dark:text-[#F2EFEA] truncate">
                          {item.displayName || item.id}
                        </p>
                        {(item.description || meta) && (
                          <p className="text-xs text-[#6E675F] dark:text-[#9A9289] truncate">
                            {item.description || meta}
                          </p>
                        )}
                      </div>
                      {selected && (
                        <Check className="w-4 h-4 text-[#7A2E4D] dark:text-[#DC8CAE] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
