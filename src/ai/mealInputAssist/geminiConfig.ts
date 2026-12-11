export const GEMINI_FLASH_LITE_MODEL_ID = 'gemini-3.5-flash-lite';
export const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const GEMINI_API_TIMEOUT_MS = 10_000;
export const GEMINI_IMAGE_MAX_DIMENSION = 768;
export const GEMINI_IMAGE_QUALITY_PERCENT = 70;
export const GEMINI_MAX_OUTPUT_TOKENS = 256;
export const GEMINI_TEMPERATURE = 0.2;
export const GEMINI_NOTE_DRAFT_MAX_LENGTH = 120;
export const GEMINI_FLASH_LITE_DISPLAY_NAME = 'Gemini (Flash-Lite)';
export const GEMINI_FLASH_LITE_SOURCE_ID = 'gemini-flash-lite';

/** Builds the Gemini REST API generateContent endpoint URL without embedding credentials in query params. */
export function buildGeminiGenerateContentUrl(
  modelId: string = GEMINI_FLASH_LITE_MODEL_ID
): string {
  const safeModelId = modelId.trim() || GEMINI_FLASH_LITE_MODEL_ID;
  return `${GEMINI_API_BASE_URL}/${encodeURIComponent(safeModelId)}:generateContent`;
}
