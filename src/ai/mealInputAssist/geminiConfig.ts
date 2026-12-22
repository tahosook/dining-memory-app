export const DEFAULT_GEMINI_MODEL_ID = 'gemini-flash-lite-latest';
export const GEMINI_FLASH_LITE_MODEL_ID = DEFAULT_GEMINI_MODEL_ID;
export const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const GEMINI_API_TIMEOUT_MS = 60_000;
export const GEMINI_IMAGE_MAX_DIMENSION = 768;
export const GEMINI_IMAGE_QUALITY_PERCENT = 70;
export const GEMINI_MAX_OUTPUT_TOKENS = 2048;
export const GEMINI_NOTE_DRAFT_MAX_LENGTH = 120;
export const GEMINI_FLASH_LITE_DISPLAY_NAME = 'Gemini (Flash-Lite)';
export const GEMINI_FLASH_LITE_SOURCE_ID = 'gemini-flash-lite';

export const GEMINI_MODEL_PRESETS = [
  {
    id: 'gemini-flash-lite-latest',
    label: 'Flash-Lite 最新（既定）',
    shortLabel: 'Flash-Lite 最新',
    comparisonTitle: 'Gemini（Flash-Lite 最新・クラウド）',
    description: '高速・軽量な最新 Flash-Lite モデル（既定）。',
  },
  {
    id: 'gemini-flash-latest',
    label: 'Flash 最新',
    shortLabel: 'Flash 最新',
    comparisonTitle: 'Gemini（Flash 最新・クラウド）',
    description: 'バランスと精度重視の最新 Flash モデル。',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4 Hydrogen',
    comparisonTitle: 'Gemini（4 Hydrogen・クラウド）',
    description: 'Gemini 4 Hydrogen モデル。',
  },
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    shortLabel: 'Gemini Helium',
    comparisonTitle: 'Gemini（Helium・クラウド）',
    description: '普段使い候補の Gemini Helium モデル。',
  },
  {
    id: 'gemma-4-31b-it',
    label: 'Gemma 4 31B',
    shortLabel: 'Gemma 4 31B',
    comparisonTitle: 'Gemma（4 31B・クラウド）',
    description: 'Gemma 4 31B 指示チューニング済みモデル。',
  },
] as const;

export type GeminiPresetModelId = (typeof GEMINI_MODEL_PRESETS)[number]['id'];

/** Normalizes any stored/optional Gemini model ID, falling back to `DEFAULT_GEMINI_MODEL_ID`. */
export function normalizeGeminiModelId(modelId?: string | null): string {
  if (typeof modelId !== 'string') {
    return DEFAULT_GEMINI_MODEL_ID;
  }
  const trimmed = modelId.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_GEMINI_MODEL_ID;
}

/** Validates a user-provided Gemini model ID before persisting it. */
export function validateGeminiModelIdInput(rawModelId: string): string {
  const trimmed = rawModelId.trim();
  if (!trimmed) {
    throw new Error('モデル ID を入力してください。');
  }
  if (/\s/.test(trimmed)) {
    throw new Error('モデル ID に空白や改行を含めないでください。');
  }
  if (/[/?#&]/.test(trimmed)) {
    throw new Error('モデル ID に使用できない記号が含まれています。');
  }
  return trimmed;
}

/** Returns true when `modelId` matches one of the built-in Gemini/Gemma preset choices. */
export function isPresetGeminiModelId(
  modelId: string | null | undefined
): modelId is GeminiPresetModelId {
  if (typeof modelId !== 'string') {
    return false;
  }
  return GEMINI_MODEL_PRESETS.some(preset => preset.id === modelId.trim());
}

/** Returns a concise human-readable label for a selected Gemini/Gemma model ID. */
export function formatGeminiModelShortName(modelId?: string | null): string {
  const normalized = normalizeGeminiModelId(modelId);
  const preset = GEMINI_MODEL_PRESETS.find(item => item.id === normalized);
  return preset ? preset.shortLabel : normalized;
}

/** Returns the comparison panel display title reflecting the active Gemini/Gemma model. */
export function formatGeminiModelComparisonTitle(modelId?: string | null): string {
  const normalized = normalizeGeminiModelId(modelId);
  const preset = GEMINI_MODEL_PRESETS.find(item => item.id === normalized);
  if (preset) {
    return preset.comparisonTitle;
  }
  const familyPrefix = normalized.toLowerCase().startsWith('gemma') ? 'Gemma' : 'Gemini';
  return `${familyPrefix}（${normalized}・クラウド）`;
}

const THINKING_CONFIG_SUPPORTED_ALIASES = new Set<string>([
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
]);

const THINKING_CONFIG_SUPPORTED_GEMINI_MAJOR_PATTERN = /^gemini-([3-9]|[1-9]\d+)(?:[.-]|$)/;

/**
 * Returns true only for Gemini models verified to accept `generationConfig.thinkingConfig`
 * (`gemini-flash-lite-latest`, `gemini-flash-latest`, and `gemini-3+` / `gemini-4+` families).
 * Omits `thinkingConfig` for Gemma (`gemma-*`), legacy Gemini (`gemini-2.5-*`, etc.), and unknown custom IDs.
 */
export function supportsGeminiThinkingConfig(modelId?: string | null): boolean {
  const normalized = normalizeGeminiModelId(modelId).toLowerCase();
  return (
    THINKING_CONFIG_SUPPORTED_ALIASES.has(normalized) ||
    THINKING_CONFIG_SUPPORTED_GEMINI_MAJOR_PATTERN.test(normalized)
  );
}

/** Builds the Gemini REST API generateContent endpoint URL without embedding credentials in query params. */
export function buildGeminiGenerateContentUrl(modelId: string = DEFAULT_GEMINI_MODEL_ID): string {
  const safeModelId = normalizeGeminiModelId(modelId);
  return `${GEMINI_API_BASE_URL}/${encodeURIComponent(safeModelId)}:generateContent`;
}
