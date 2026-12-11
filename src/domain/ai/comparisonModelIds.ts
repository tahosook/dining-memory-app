import {
  MEDIAPIPE_CLASSIFIER_MODEL_IDS,
  type MediaPipeClassifierModelId,
} from './mediapipeModelIds';

export const LOCAL_COMPARISON_MODEL_IDS = MEDIAPIPE_CLASSIFIER_MODEL_IDS;

export const GEMINI_COMPARISON_MODEL_ID = 'gemini_flash_lite' as const;

export type GeminiComparisonModelId = typeof GEMINI_COMPARISON_MODEL_ID;

export const COMPARISON_MODEL_IDS = [
  ...MEDIAPIPE_CLASSIFIER_MODEL_IDS,
  GEMINI_COMPARISON_MODEL_ID,
] as const;

export type ComparisonModelId = (typeof COMPARISON_MODEL_IDS)[number];

/** Returns true when the given value matches the Gemini comparison candidate ID. */
export function isGeminiComparisonModelId(
  value: string | null | undefined
): value is GeminiComparisonModelId {
  return value === GEMINI_COMPARISON_MODEL_ID;
}

/** Returns true when the given value matches any supported comparison candidate ID (local or Gemini). */
export function isComparisonModelId(value: string | null | undefined): value is ComparisonModelId {
  return typeof value === 'string' && (COMPARISON_MODEL_IDS as readonly string[]).includes(value);
}

export type { MediaPipeClassifierModelId };
