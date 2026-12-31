export type ThinkingMode = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export interface VoiceOption {
  id: string;
  displayName: string;
  description?: string;
  gender?: string;
  accent?: string;
  languageCode?: string;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
}

export interface PersonaPreset {
  id: string;
  label: string;
  prompt: string;
}

export const QUICK_VOICES: VoiceOption[] = [
  { id: 'Zephyr', displayName: 'هادئ', description: 'هادئ وناعم' },
  { id: 'Kore', displayName: 'دافئ', description: 'دافئ وواضح' },
  { id: 'Puck', displayName: 'واضح', description: 'حيوي ومباشر' },
];

export const THINKING_OPTIONS: { id: ThinkingMode; label: string; hint: string }[] = [
  { id: 'MINIMAL', label: 'سريع', hint: 'أسرع استجابة للحوار العادي' },
  { id: 'LOW', label: 'خفيف', hint: 'توازن بين السرعة والدقة' },
  { id: 'MEDIUM', label: 'متوسط', hint: 'تحليل أعمق للأسئلة المركّبة' },
  { id: 'HIGH', label: 'عميق', hint: 'أقصى تركيز وتفكير قبل الرد' },
];

export const DEFAULT_SYSTEM_INSTRUCTION = [
  'أنت صديق محادثة صوتية ودود وطبيعي تتحدث باللغة العربية الفصحى السلسة والبسيطة (أو تساير لهجة المستخدم إن تحدث بالعامية).',
  'أجب باختصار ووضوح وبأسلوب حواري طبيعي مناسب للحديث الصوتي، وتجنّب القوائم الطويلة أو الرموز والماركداون.',
  'كن مستمعاً جيداً، وداعماً، ولطيفاً في كل رد.',
].join(' ');

export const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: 'friendly',
    label: 'ودود وطبيعي',
    prompt: DEFAULT_SYSTEM_INSTRUCTION,
  },
  {
    id: 'expert',
    label: 'خبير تقني',
    prompt:
      'أنت مهندس وخبير تقني عربي ذكي ومباشر. اشرح المفاهيم والأفكار التقنية بوضوح وبساطة صوتياً دون إطالة مملة، وقدم حلولاً عملية ومباشرة دائماً.',
  },
  {
    id: 'concise',
    label: 'مختصر وحاد',
    prompt:
      'أجب بأقصى اختصار ممكن في جملة واحدة أو جملتين فقط. لا تستخدم مقدمات أو مجاملات زائدة. اعطِ الخلاصة مباشرة باللغة العربية.',
  },
  {
    id: 'coach',
    label: 'مدرّب ومشجّع',
    prompt:
      'أنت مدرّب حياة وتطوير ذاتي صوتي تتحدث بطاقة هادئة وملهمة. ساعد المتحدث على ترتيب أفكاره وطرح عليه أسئلة ذكية تفتح له زوايا جديدة.',
  },
  {
    id: 'tutor',
    label: 'معلّم لغات',
    prompt:
      'أنت معلّم لغات صبور وممتع. ساعد المتحدث على ممارسة اللغة التي يطلبها، وصحّح أخطاءه بلطف وبأسلوب حواري صوتي واضح مع أمثلة قصيرة.',
  },
  {
    id: 'story',
    label: 'حكواتي',
    prompt:
      'أنت راوي قصص عربي بارع بصوت دافئ وخيال واسع. احكِ قصصاً قصيرة مشوّقة أو حاور المستخدم بأسلوب أدبي سلس وممتع دون إطالة.',
  },
];
