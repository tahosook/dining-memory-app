import ImageResizer from '@bam.tech/react-native-image-resizer';
import { EncodingType, deleteAsync, readAsStringAsync } from 'expo-file-system/legacy';
import { CUISINE_TYPE_OPTIONS } from '../../constants/MealOptions';
import { sanitizeLogObject, sanitizeTextForLog } from '../../utils/logSanitizer';
import {
  buildGeminiGenerateContentUrl,
  GEMINI_API_TIMEOUT_MS,
  GEMINI_FLASH_LITE_MODEL_ID,
  GEMINI_FLASH_LITE_SOURCE_ID,
  GEMINI_IMAGE_MAX_DIMENSION,
  GEMINI_IMAGE_QUALITY_PERCENT,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_NOTE_DRAFT_MAX_LENGTH,
  supportsGeminiThinkingConfig,
} from './geminiConfig';
import { normalizeMealInputAssistResult } from './normalizer';
import type { MealInputAssistSuggestions } from './types';

export type GeminiFlashLiteErrorCode =
  | 'E_GEMINI_MISSING_KEY'
  | 'E_GEMINI_MISSING_PHOTO'
  | 'E_GEMINI_PREPARE_PHOTO'
  | 'E_GEMINI_OFFLINE'
  | 'E_GEMINI_TIMEOUT'
  | 'E_GEMINI_ABORTED'
  | 'E_GEMINI_AUTH'
  | 'E_GEMINI_RATE_LIMIT'
  | 'E_GEMINI_HTTP'
  | 'E_GEMINI_INVALID_RESPONSE';

export type GeminiFlashLiteOutcome =
  | {
      status: 'success';
      modelVersion: string;
      latencyMs: number;
      suggestions: MealInputAssistSuggestions;
    }
  | {
      status: 'error';
      modelVersion: string;
      latencyMs: number;
      errorCode: GeminiFlashLiteErrorCode;
      errorMessage: string;
    };

export interface GeminiFlashLiteClassifyInput {
  photoUri: string;
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  modelId?: string;
  fetchFn?: typeof fetch;
  preparePhotoBase64?: (photoUri: string) => Promise<string>;
}

const GEMINI_SYSTEM_INSTRUCTION = [
  'You are a Japanese dining photo assistant.',
  'Inspect ONLY the provided food photo.',
  'Identify the most likely concise Japanese dish name candidates (up to 3), the meal cuisine category, and an optional short Japanese memo draft summarizing visible dishes, main ingredients, or cooking style.',
  `The cuisineType MUST be exactly one of: ${CUISINE_TYPE_OPTIONS.join(', ')}. Use "その他" for drinks, sweets, cafe snacks, or mixed/uncertain meals.`,
  `Keep noteDraft concise (max ${GEMINI_NOTE_DRAFT_MAX_LENGTH} characters) or null if nothing clear is visible.`,
  'If the photo is blurry or non-food, return an empty mealNames array and confidence 0.',
  'Respond strictly as JSON matching the requested schema.',
].join(' ');

const GEMINI_USER_PROMPT =
  '写真から食事の候補（mealNames 最大3件、cuisineType、任意の短い noteDraft、confidence 0〜1）をJSONで返してください。';

interface GeminiApiResponseShape {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: unknown;
      }>;
    };
  }>;
}

interface ParsedGeminiJsonPayload {
  mealNames?: unknown;
  cuisineType?: unknown;
  noteDraft?: unknown;
  confidence?: unknown;
}

function roundLatencyMs(startedAt: number): number {
  const elapsed = Date.now() - startedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0) {
    return 0;
  }
  return Math.round(elapsed * 10) / 10;
}

/**
 * Resizes the photo cleanly with EXIF stripped (`keepMeta: false`) before encoding as Base64.
 * Ensures GPS coordinates, timestamps, and camera metadata never leave the device.
 */
export async function prepareGeminiPhotoBase64(photoUri: string): Promise<string> {
  const resizedPhoto = await ImageResizer.createResizedImage(
    photoUri,
    GEMINI_IMAGE_MAX_DIMENSION,
    GEMINI_IMAGE_MAX_DIMENSION,
    'JPEG',
    GEMINI_IMAGE_QUALITY_PERCENT,
    0,
    undefined,
    false,
    {
      mode: 'contain',
      onlyScaleDown: true,
    }
  );

  try {
    return await readAsStringAsync(resizedPhoto.uri, {
      encoding: EncodingType.Base64,
    });
  } finally {
    if (resizedPhoto.uri && resizedPhoto.uri !== photoUri) {
      await deleteAsync(resizedPhoto.uri, { idempotent: true }).catch(cleanupError => {
        console.warn('Failed to delete temporary Gemini photo:', sanitizeLogObject(cleanupError));
      });
    }
  }
}

function buildGeminiRequestBody(base64Jpeg: string, modelId: string) {
  return {
    systemInstruction: {
      parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          { text: GEMINI_USER_PROMPT },
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: base64Jpeg,
            },
          },
        ],
      },
    ],
    generationConfig: {
      maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
      ...(supportsGeminiThinkingConfig(modelId)
        ? { thinkingConfig: { thinkingLevel: 'low' } }
        : {}),
      responseMimeType: 'application/json',
      responseJsonSchema: {
        type: 'object',
        required: ['mealNames', 'cuisineType', 'confidence'],
        properties: {
          mealNames: {
            type: 'array',
            items: { type: 'string' },
          },
          cuisineType: {
            type: 'string',
            enum: [...CUISINE_TYPE_OPTIONS],
          },
          noteDraft: {
            type: ['string', 'null'],
          },
          confidence: {
            type: 'number',
          },
        },
      },
    },
  };
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('```')) {
    return trimmed;
  }
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function parseGeminiStructuredOutput(responseJson: unknown): MealInputAssistSuggestions | null {
  if (!responseJson || typeof responseJson !== 'object') {
    return null;
  }

  const typed = responseJson as GeminiApiResponseShape;
  const parts = typed.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    return null;
  }

  const text = parts
    .map(part => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  if (!text) {
    return null;
  }

  let parsedPayload: ParsedGeminiJsonPayload;
  try {
    const raw = JSON.parse(stripJsonCodeFences(text)) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    parsedPayload = raw as ParsedGeminiJsonPayload;
  } catch {
    return null;
  }

  if (!Array.isArray(parsedPayload.mealNames)) {
    return null;
  }

  const rawConfidence =
    typeof parsedPayload.confidence === 'number' && !Number.isNaN(parsedPayload.confidence)
      ? Math.min(Math.max(parsedPayload.confidence, 0), 1)
      : undefined;

  const mealNames = parsedPayload.mealNames
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(value => ({
      value,
      confidence: rawConfidence,
    }));

  const cuisineTypes =
    typeof parsedPayload.cuisineType === 'string' && parsedPayload.cuisineType.trim().length > 0
      ? [{ value: parsedPayload.cuisineType, confidence: rawConfidence }]
      : [];

  const rawNoteDraft =
    typeof parsedPayload.noteDraft === 'string'
      ? parsedPayload.noteDraft.trim().slice(0, GEMINI_NOTE_DRAFT_MAX_LENGTH)
      : '';
  const noteDraft = rawNoteDraft
    ? {
        value: rawNoteDraft,
        confidence: rawConfidence,
      }
    : null;

  return normalizeMealInputAssistResult({
    source: GEMINI_FLASH_LITE_SOURCE_ID,
    mealNames,
    cuisineTypes,
    noteDraft,
  });
}

const MAX_HTTP_ERROR_DETAIL_LENGTH = 200;

function sanitizeGeminiErrorText(rawText: string, apiKey: string): string {
  if (!rawText || typeof rawText !== 'string') {
    return '';
  }

  let sanitized = rawText;
  const trimmedKey = apiKey.trim();
  if (trimmedKey.length >= 4) {
    sanitized = sanitized.split(trimmedKey).join('[MASKED_SECRET]');
  }
  sanitized = sanitizeTextForLog(sanitized).replace(/\s+/g, ' ').trim();
  if (sanitized.length <= MAX_HTTP_ERROR_DETAIL_LENGTH) {
    return sanitized;
  }
  return `${sanitized.slice(0, MAX_HTTP_ERROR_DETAIL_LENGTH - 1)}…`;
}

function extractApiErrorDetailFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const errorCandidate = Array.isArray(payload)
    ? (payload[0] as { error?: unknown } | undefined)?.error
    : ((payload as { error?: unknown }).error ?? payload);
  if (!errorCandidate || typeof errorCandidate !== 'object') {
    return '';
  }

  const typed = errorCandidate as { status?: unknown; message?: unknown };
  const apiStatus = typeof typed.status === 'string' ? typed.status.trim() : '';
  const apiMessage = typeof typed.message === 'string' ? typed.message.trim() : '';

  if (apiStatus && apiMessage) {
    return apiMessage.startsWith(apiStatus) ? apiMessage : `${apiStatus}: ${apiMessage}`;
  }
  return apiMessage || apiStatus;
}

async function extractSanitizedHttpErrorDetail(
  response: Pick<Response, 'statusText'> & {
    text?: () => Promise<string>;
    json?: () => Promise<unknown>;
  },
  apiKey: string
): Promise<string> {
  let rawDetail = '';

  if (typeof response.text === 'function') {
    try {
      const bodyText = await response.text();
      if (typeof bodyText === 'string' && bodyText.trim()) {
        try {
          const parsed = JSON.parse(bodyText) as unknown;
          rawDetail = extractApiErrorDetailFromPayload(parsed) || bodyText;
        } catch {
          rawDetail = bodyText;
        }
      }
    } catch {
      rawDetail = '';
    }
  } else if (typeof response.json === 'function') {
    try {
      const parsed = await response.json();
      rawDetail = extractApiErrorDetailFromPayload(parsed);
    } catch {
      rawDetail = '';
    }
  }

  if (!rawDetail && typeof response.statusText === 'string' && response.statusText.trim()) {
    rawDetail = response.statusText;
  }

  return sanitizeGeminiErrorText(rawDetail, apiKey);
}

function mapHttpError(
  status: number,
  apiDetail: string
): {
  errorCode: GeminiFlashLiteErrorCode;
  errorMessage: string;
} {
  if (status === 401 || status === 403) {
    return {
      errorCode: 'E_GEMINI_AUTH',
      errorMessage: apiDetail
        ? `API キーエラー (HTTP ${status}): ${apiDetail}`
        : `API キーが無効、または権限がありません (HTTP ${status})。`,
    };
  }
  if (status === 429) {
    return {
      errorCode: 'E_GEMINI_RATE_LIMIT',
      errorMessage: apiDetail
        ? `API 利用上限エラー (HTTP ${status}): ${apiDetail}`
        : `API の利用上限に達しました (HTTP ${status})。時間をおいて再試行してください。`,
    };
  }
  return {
    errorCode: 'E_GEMINI_HTTP',
    errorMessage: apiDetail
      ? `HTTP ${status}: ${apiDetail}`
      : `Gemini API からエラーが返されました (HTTP ${status})。`,
  };
}

function createErrorOutcome(
  modelVersion: string,
  startedAt: number,
  errorCode: GeminiFlashLiteErrorCode,
  errorMessage: string
): GeminiFlashLiteOutcome {
  return {
    status: 'error',
    modelVersion,
    latencyMs: roundLatencyMs(startedAt),
    errorCode,
    errorMessage,
  };
}

/**
 * Classifies a meal photo with Gemini Flash-Lite using an EXIF-stripped downsized JPEG and
 * blind structured outputs. Never throws; all errors return a structured error outcome.
 */
export async function classifyWithGeminiFlashLite({
  photoUri,
  apiKey,
  signal,
  timeoutMs = GEMINI_API_TIMEOUT_MS,
  modelId = GEMINI_FLASH_LITE_MODEL_ID,
  fetchFn = fetch,
  preparePhotoBase64 = prepareGeminiPhotoBase64,
}: GeminiFlashLiteClassifyInput): Promise<GeminiFlashLiteOutcome> {
  const startedAt = Date.now();
  const modelVersion = modelId.trim() || GEMINI_FLASH_LITE_MODEL_ID;
  const trimmedApiKey = apiKey.trim();

  if (!trimmedApiKey) {
    return createErrorOutcome(
      modelVersion,
      startedAt,
      'E_GEMINI_MISSING_KEY',
      'Gemini API キーが設定されていません。'
    );
  }

  if (!photoUri.trim()) {
    return createErrorOutcome(
      modelVersion,
      startedAt,
      'E_GEMINI_MISSING_PHOTO',
      '写真を確認できないため実行できません。'
    );
  }

  if (signal?.aborted) {
    return createErrorOutcome(
      modelVersion,
      startedAt,
      'E_GEMINI_ABORTED',
      'リクエストがキャンセルされました。'
    );
  }

  let base64Jpeg: string;
  try {
    base64Jpeg = await preparePhotoBase64(photoUri);
  } catch (prepareError) {
    console.warn('Failed to prepare Gemini photo:', sanitizeLogObject(prepareError));
    return createErrorOutcome(
      modelVersion,
      startedAt,
      'E_GEMINI_PREPARE_PHOTO',
      '画像の準備に失敗しました。'
    );
  }

  if (signal?.aborted) {
    return createErrorOutcome(
      modelVersion,
      startedAt,
      'E_GEMINI_ABORTED',
      'リクエストがキャンセルされました。'
    );
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };
  if (signal) {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutHandle = setTimeout(
    () => {
      timedOut = true;
      controller.abort();
    },
    Math.max(1, timeoutMs)
  );

  try {
    const response = await fetchFn(buildGeminiGenerateContentUrl(modelVersion), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedApiKey,
      },
      body: JSON.stringify(buildGeminiRequestBody(base64Jpeg, modelVersion)),
      signal: controller.signal,
    });

    if (!response.ok) {
      const apiDetail = await extractSanitizedHttpErrorDetail(response, trimmedApiKey);
      const httpError = mapHttpError(response.status, apiDetail);
      return createErrorOutcome(
        modelVersion,
        startedAt,
        httpError.errorCode,
        httpError.errorMessage
      );
    }

    let jsonBody: unknown;
    try {
      jsonBody = await response.json();
    } catch {
      return createErrorOutcome(
        modelVersion,
        startedAt,
        'E_GEMINI_INVALID_RESPONSE',
        'Gemini の応答を解析できませんでした。'
      );
    }

    const suggestions = parseGeminiStructuredOutput(jsonBody);
    if (!suggestions) {
      return createErrorOutcome(
        modelVersion,
        startedAt,
        'E_GEMINI_INVALID_RESPONSE',
        'Gemini から有効な候補形式を受け取れませんでした。'
      );
    }

    return {
      status: 'success',
      modelVersion,
      latencyMs: roundLatencyMs(startedAt),
      suggestions,
    };
  } catch (error) {
    if (signal?.aborted && !timedOut) {
      return createErrorOutcome(
        modelVersion,
        startedAt,
        'E_GEMINI_ABORTED',
        'リクエストがキャンセルされました。'
      );
    }

    if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
      return createErrorOutcome(
        modelVersion,
        startedAt,
        'E_GEMINI_TIMEOUT',
        '応答がタイムアウトしました。'
      );
    }

    console.warn('Gemini Flash-Lite request failed:', sanitizeLogObject(error));
    return createErrorOutcome(
      modelVersion,
      startedAt,
      'E_GEMINI_OFFLINE',
      'オフラインまたは通信エラーのため取得できませんでした。'
    );
  } finally {
    clearTimeout(timeoutHandle);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
