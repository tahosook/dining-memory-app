import { Platform } from 'react-native';
import {
  GEMINI_COMPARISON_MODEL_ID,
  type ComparisonModelId,
} from '../../domain/ai/comparisonModelIds';
import {
  MEDIAPIPE_CLASSIFIER_MODEL_IDS,
  PERSONAL_DUAL_DISH_SUBMODEL_IDS,
  type MediaPipeClassifierModelId,
} from '../../domain/ai/mediapipeModelIds';
import { sanitizeLogObject } from '../../utils/logSanitizer';
import { DEFAULT_GEMINI_MODEL_ID, normalizeGeminiModelId } from './geminiConfig';
import {
  classifyWithGeminiFlashLite,
  type GeminiFlashLiteClassifyInput,
  type GeminiFlashLiteOutcome,
} from './geminiFlashLiteProvider';
import {
  extractMultiModelPredictionInsights,
  normalizeMediaPipeStaticImageResult,
  type MultiModelTopRawLabels,
} from './mediapipeStaticImageNormalizer';
import {
  getMediaPipeMealInputAssistNativeModule,
  type MediaPipeBatchModelOutcome,
  type MediaPipeMealInputAssistNativeModule,
  type MediaPipeStaticImageRawResult,
} from './mediapipeStaticImageTypes';
import { MEDIAPIPE_CLASSIFIER_MODELS } from './modelConfig';
import { normalizeMealInputAssistResult } from './normalizer';
import { prepareMealInputAssistRequest } from './preparedPhoto';
import {
  EMPTY_MEAL_INPUT_ASSIST_SUGGESTIONS,
  type MealInputAssistRequest,
  type MealInputAssistSuggestions,
} from './types';

export type MultiModelSlotStatus = 'idle' | 'running' | 'success' | 'not_installed' | 'error';

export interface MultiModelPredictionEntry {
  modelId: ComparisonModelId;
  modelVersion: string;
  status: MultiModelSlotStatus;
  latencyMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  suggestions: MealInputAssistSuggestions;
  topRawLabels: MultiModelTopRawLabels | null;
  derivedScene: string | null;
}

export type MultiModelPredictionsMap = Record<
  MediaPipeClassifierModelId,
  MultiModelPredictionEntry
> & {
  gemini_flash_lite?: MultiModelPredictionEntry;
};

export interface GeminiComparisonRunnerInput {
  photoUri: string;
  apiKey: string;
  modelId?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  classifyFn?: (input: GeminiFlashLiteClassifyInput) => Promise<GeminiFlashLiteOutcome>;
}

export type GeminiComparisonRunner = (
  input: GeminiComparisonRunnerInput
) => Promise<MultiModelPredictionEntry>;

export interface MultiModelRunOptions {
  capturedAtMs?: number | null;
  isStale?: () => boolean;
}

export interface MultiModelRunResult {
  photoTimestampMs: number | null;
  totalLatencyMs: number;
  usedBatchNativeMethod: boolean;
  predictions: MultiModelPredictionsMap;
}

export type MultiModelMealAssistRunner = (
  request: MealInputAssistRequest,
  options?: MultiModelRunOptions
) => Promise<MultiModelRunResult>;

export type MultiModelBridgeAvailability =
  | {
      kind: 'ready';
      nativeModule: MediaPipeMealInputAssistNativeModule;
    }
  | {
      kind: 'unavailable';
      code: 'runtime_unavailable';
      reason: string;
    };

const NATIVE_MULTI_MODEL_IDS: readonly string[] = [
  'cooking_method_9class',
  'universal_dining_23class',
  PERSONAL_DUAL_DISH_SUBMODEL_IDS.main,
  PERSONAL_DUAL_DISH_SUBMODEL_IDS.side,
];

const MODEL_MISSING_REASON_SIGNATURES = [
  'model file が見つかりません',
  'model asset が見つかりません',
];

function roundLatencyMs(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value * 10) / 10;
}

function createPredictionEntry(
  modelId: ComparisonModelId,
  status: MultiModelSlotStatus = 'idle',
  overrides: Partial<Omit<MultiModelPredictionEntry, 'modelId' | 'status'>> = {}
): MultiModelPredictionEntry {
  const modelVersion =
    modelId === GEMINI_COMPARISON_MODEL_ID
      ? DEFAULT_GEMINI_MODEL_ID
      : MEDIAPIPE_CLASSIFIER_MODELS[modelId].version;
  return {
    modelId,
    modelVersion,
    status,
    latencyMs: null,
    errorCode: null,
    errorMessage: null,
    suggestions: EMPTY_MEAL_INPUT_ASSIST_SUGGESTIONS,
    topRawLabels: null,
    derivedScene: null,
    ...overrides,
  };
}

/** Creates an initial Gemini candidate slot entry for 4-candidate comparison sessions. */
export function createEmptyGeminiPredictionEntry(
  status: MultiModelSlotStatus = 'idle',
  modelId?: string | null
): MultiModelPredictionEntry {
  return createPredictionEntry(GEMINI_COMPARISON_MODEL_ID, status, {
    modelVersion: normalizeGeminiModelId(modelId),
  });
}

/** Executes the configured Gemini model independently and normalizes the outcome into a comparison entry. */
export async function runGeminiComparisonCandidate({
  photoUri,
  apiKey,
  modelId,
  signal,
  timeoutMs,
  classifyFn = classifyWithGeminiFlashLite,
}: GeminiComparisonRunnerInput): Promise<MultiModelPredictionEntry> {
  const resolvedModelId = normalizeGeminiModelId(modelId);
  const outcome = await classifyFn({
    photoUri,
    apiKey,
    modelId: resolvedModelId,
    signal,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });

  if (outcome.status === 'success') {
    return createPredictionEntry(GEMINI_COMPARISON_MODEL_ID, 'success', {
      modelVersion: outcome.modelVersion,
      latencyMs: roundLatencyMs(outcome.latencyMs),
      suggestions: outcome.suggestions,
    });
  }

  return createPredictionEntry(GEMINI_COMPARISON_MODEL_ID, 'error', {
    modelVersion: outcome.modelVersion,
    latencyMs: roundLatencyMs(outcome.latencyMs),
    errorCode: outcome.errorCode,
    errorMessage: outcome.errorMessage,
  });
}

export function createEmptyMultiModelPredictions(
  initialStatus: MultiModelSlotStatus = 'idle'
): MultiModelPredictionsMap {
  return {
    cooking_method_9class: createPredictionEntry('cooking_method_9class', initialStatus),
    universal_dining_23class: createPredictionEntry('universal_dining_23class', initialStatus),
    personal_dual_dish: createPredictionEntry('personal_dual_dish', initialStatus),
  };
}

export function getMultiModelBridgeAvailability(): MultiModelBridgeAvailability {
  if (Platform.OS !== 'android') {
    return {
      kind: 'unavailable',
      code: 'runtime_unavailable',
      reason:
        'MediaPipe static-image classifier は Android native bridge が必要なため、この platform ではまだ利用できません。',
    };
  }

  const nativeModule = getMediaPipeMealInputAssistNativeModule();
  if (
    !nativeModule ||
    (typeof nativeModule.classifyStaticImageWithModels !== 'function' &&
      typeof nativeModule.classifyStaticImageWithModel !== 'function' &&
      typeof nativeModule.classifyStaticImage !== 'function')
  ) {
    return {
      kind: 'unavailable',
      code: 'runtime_unavailable',
      reason:
        'この build には MediaPipe static-image classifier bridge がまだ組み込まれていません。',
    };
  }

  return {
    kind: 'ready',
    nativeModule,
  };
}

function isModelMissingFailure(errorCode: string | null, errorMessage: string | null): boolean {
  if (errorCode === 'E_MODEL_MISSING') {
    return true;
  }
  if (!errorMessage) {
    return false;
  }
  return MODEL_MISSING_REASON_SIGNATURES.some(signature => errorMessage.includes(signature));
}

function extractNativeError(error: unknown): {
  status: 'not_installed' | 'error';
  errorCode: string;
  errorMessage: string;
} {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
  const code = typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : null;
  const message =
    error instanceof Error
      ? error.message
      : typeof errObj?.message === 'string'
        ? errObj.message
        : '端末内解析に失敗しました。';

  if (isModelMissingFailure(code, message)) {
    return {
      status: 'not_installed',
      errorCode: code ?? 'E_MODEL_MISSING',
      errorMessage: message,
    };
  }

  return {
    status: 'error',
    errorCode: code ?? 'E_CLASSIFICATION_FAILED',
    errorMessage: message,
  };
}

function toSuccessPredictionEntry(
  modelId: MediaPipeClassifierModelId,
  rawResult: MediaPipeStaticImageRawResult,
  latencyMs: number,
  capturedAtMs: number | null
): MultiModelPredictionEntry {
  const enrichedRaw: MediaPipeStaticImageRawResult = {
    ...rawResult,
    timestamp: rawResult.timestamp ?? capturedAtMs ?? undefined,
  };
  const normalizedMediaPipe = normalizeMediaPipeStaticImageResult(enrichedRaw);
  const suggestions = normalizeMealInputAssistResult(normalizedMediaPipe.providerResult);
  const insights = extractMultiModelPredictionInsights(enrichedRaw);

  return createPredictionEntry(modelId, 'success', {
    latencyMs: roundLatencyMs(latencyMs),
    suggestions,
    topRawLabels: insights.topRawLabels,
    derivedScene: insights.derivedScene,
  });
}

function toFailurePredictionEntry(
  modelId: MediaPipeClassifierModelId,
  errorCode: string,
  errorMessage: string,
  latencyMs: number | null
): MultiModelPredictionEntry {
  const status: MultiModelSlotStatus = isModelMissingFailure(errorCode, errorMessage)
    ? 'not_installed'
    : 'error';
  return createPredictionEntry(modelId, status, {
    latencyMs: latencyMs === null ? null : roundLatencyMs(latencyMs),
    errorCode,
    errorMessage,
  });
}

function mapNativeOutcomeToSinglePrediction(
  modelId: Exclude<MediaPipeClassifierModelId, 'personal_dual_dish'>,
  outcome: MediaPipeBatchModelOutcome | undefined,
  capturedAtMs: number | null
): MultiModelPredictionEntry {
  if (!outcome) {
    return toFailurePredictionEntry(
      modelId,
      'E_MODEL_MISSING_OUTCOME',
      '推論結果を取得できませんでした。',
      null
    );
  }
  if (outcome.status === 'success') {
    return toSuccessPredictionEntry(modelId, outcome.result, outcome.latencyMs, capturedAtMs);
  }
  return toFailurePredictionEntry(
    modelId,
    outcome.errorCode,
    outcome.errorMessage,
    outcome.latencyMs
  );
}

function mapNativeOutcomesToDualPrediction(
  mainOutcome: MediaPipeBatchModelOutcome | undefined,
  sideOutcome: MediaPipeBatchModelOutcome | undefined,
  capturedAtMs: number | null
): MultiModelPredictionEntry {
  if (!mainOutcome || !sideOutcome) {
    return toFailurePredictionEntry(
      'personal_dual_dish',
      'E_MODEL_MISSING_OUTCOME',
      '主菜・副菜モデルの推論結果を取得できませんでした。',
      null
    );
  }

  const combinedLatencyMs = roundLatencyMs(
    (mainOutcome.latencyMs ?? 0) + (sideOutcome.latencyMs ?? 0)
  );

  if (mainOutcome.status === 'success' && sideOutcome.status === 'success') {
    const combinedRaw: MediaPipeStaticImageRawResult = {
      photoUri: mainOutcome.result.photoUri,
      categories: [
        ...(mainOutcome.result.categories ?? []),
        ...(sideOutcome.result.categories ?? []),
      ],
      classifierName: 'personal-dual-dish-classifier',
      modelVersion: MEDIAPIPE_CLASSIFIER_MODELS.personal_dual_dish.version,
      timestamp: capturedAtMs ?? Date.now(),
    };
    return toSuccessPredictionEntry(
      'personal_dual_dish',
      combinedRaw,
      combinedLatencyMs,
      capturedAtMs
    );
  }

  const mainMissing =
    mainOutcome.status === 'error' &&
    isModelMissingFailure(mainOutcome.errorCode, mainOutcome.errorMessage);
  const sideMissing =
    sideOutcome.status === 'error' &&
    isModelMissingFailure(sideOutcome.errorCode, sideOutcome.errorMessage);

  const primaryFailure =
    mainMissing && mainOutcome.status === 'error'
      ? mainOutcome
      : sideMissing && sideOutcome.status === 'error'
        ? sideOutcome
        : mainOutcome.status === 'error'
          ? mainOutcome
          : (sideOutcome as Extract<MediaPipeBatchModelOutcome, { status: 'error' }>);

  return toFailurePredictionEntry(
    'personal_dual_dish',
    primaryFailure.errorCode,
    primaryFailure.errorMessage,
    combinedLatencyMs
  );
}

async function runSingleNativeModelSequentially(
  nativeModule: MediaPipeMealInputAssistNativeModule,
  preparedPhotoUri: string,
  nativeModelId: string
): Promise<MediaPipeBatchModelOutcome> {
  const startedAt = Date.now();
  try {
    let rawResult: MediaPipeStaticImageRawResult;
    if (typeof nativeModule.classifyStaticImageWithModel === 'function') {
      rawResult = await nativeModule.classifyStaticImageWithModel(preparedPhotoUri, nativeModelId);
    } else if (
      nativeModelId === 'cooking_method_9class' &&
      typeof nativeModule.classifyStaticImage === 'function'
    ) {
      rawResult = await nativeModule.classifyStaticImage(preparedPhotoUri);
    } else {
      return {
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorCode: 'E_MODEL_MISSING',
        errorMessage: `このネイティブビルドではモデル ${nativeModelId} を個別に実行できません。`,
      };
    }

    return {
      status: 'success',
      latencyMs: Date.now() - startedAt,
      result: rawResult,
    };
  } catch (error) {
    const parsed = extractNativeError(error);
    return {
      status: 'error',
      latencyMs: Date.now() - startedAt,
      errorCode: parsed.errorCode,
      errorMessage: parsed.errorMessage,
    };
  }
}

/**
 * Executes all 3 fixed MediaPipe classifiers on a single shared downsized image.
 * Prefers native batch `classifyStaticImageWithModels` and falls back to sequential
 * per-model invocation when running against an older native binary.
 */
export async function runMultiModelMealInputAssist(
  request: MealInputAssistRequest,
  options?: MultiModelRunOptions
): Promise<MultiModelRunResult> {
  const capturedAtMs = options?.capturedAtMs ?? null;
  const availability = getMultiModelBridgeAvailability();
  if (availability.kind !== 'ready') {
    throw new Error(availability.reason);
  }

  let cleanupPrepared = async () => {};
  const runStartedAt = Date.now();

  try {
    const prepared = await prepareMealInputAssistRequest(request);
    cleanupPrepared = prepared.cleanup;

    if (options?.isStale?.()) {
      return {
        photoTimestampMs: capturedAtMs,
        totalLatencyMs: roundLatencyMs(Date.now() - runStartedAt),
        usedBatchNativeMethod: false,
        predictions: createEmptyMultiModelPredictions('idle'),
      };
    }

    const { nativeModule } = availability;
    const preparedPhotoUri = prepared.request.photoUri;

    if (typeof nativeModule.classifyStaticImageWithModels === 'function') {
      const batchResponse = await nativeModule.classifyStaticImageWithModels(preparedPhotoUri, [
        ...NATIVE_MULTI_MODEL_IDS,
      ]);

      return {
        photoTimestampMs: capturedAtMs,
        totalLatencyMs: roundLatencyMs(batchResponse.totalLatencyMs ?? Date.now() - runStartedAt),
        usedBatchNativeMethod: true,
        predictions: {
          cooking_method_9class: mapNativeOutcomeToSinglePrediction(
            'cooking_method_9class',
            batchResponse.results?.cooking_method_9class,
            capturedAtMs
          ),
          universal_dining_23class: mapNativeOutcomeToSinglePrediction(
            'universal_dining_23class',
            batchResponse.results?.universal_dining_23class,
            capturedAtMs
          ),
          personal_dual_dish: mapNativeOutcomesToDualPrediction(
            batchResponse.results?.[PERSONAL_DUAL_DISH_SUBMODEL_IDS.main],
            batchResponse.results?.[PERSONAL_DUAL_DISH_SUBMODEL_IDS.side],
            capturedAtMs
          ),
        },
      };
    }

    // Sequential fallback for older native binaries without `classifyStaticImageWithModels`
    const sequentialOutcomes: Record<string, MediaPipeBatchModelOutcome> = {};
    for (const nativeModelId of NATIVE_MULTI_MODEL_IDS) {
      if (options?.isStale?.()) {
        return {
          photoTimestampMs: capturedAtMs,
          totalLatencyMs: roundLatencyMs(Date.now() - runStartedAt),
          usedBatchNativeMethod: false,
          predictions: createEmptyMultiModelPredictions('idle'),
        };
      }
      sequentialOutcomes[nativeModelId] = await runSingleNativeModelSequentially(
        nativeModule,
        preparedPhotoUri,
        nativeModelId
      );
    }

    return {
      photoTimestampMs: capturedAtMs,
      totalLatencyMs: roundLatencyMs(Date.now() - runStartedAt),
      usedBatchNativeMethod: false,
      predictions: {
        cooking_method_9class: mapNativeOutcomeToSinglePrediction(
          'cooking_method_9class',
          sequentialOutcomes.cooking_method_9class,
          capturedAtMs
        ),
        universal_dining_23class: mapNativeOutcomeToSinglePrediction(
          'universal_dining_23class',
          sequentialOutcomes.universal_dining_23class,
          capturedAtMs
        ),
        personal_dual_dish: mapNativeOutcomesToDualPrediction(
          sequentialOutcomes[PERSONAL_DUAL_DISH_SUBMODEL_IDS.main],
          sequentialOutcomes[PERSONAL_DUAL_DISH_SUBMODEL_IDS.side],
          capturedAtMs
        ),
      },
    };
  } finally {
    await cleanupPrepared().catch(cleanupError => {
      console.warn(
        'Failed to clean up prepared multi-model AI request:',
        sanitizeLogObject(cleanupError)
      );
    });
  }
}

/**
 * Prewarms all supported MediaPipe classifier models on Android when supported by the native module.
 */
export async function prewarmMultiModelMealInputAssist(modelIds?: string[]): Promise<void> {
  const availability = getMultiModelBridgeAvailability();
  if (availability.kind !== 'ready') {
    return;
  }
  const { nativeModule } = availability;
  if (typeof nativeModule.prewarmModels === 'function') {
    await nativeModule.prewarmModels(modelIds ?? null);
    return;
  }
  if (typeof nativeModule.getClassifierStatus === 'function') {
    await nativeModule.getClassifierStatus();
  }
}

export { MEDIAPIPE_CLASSIFIER_MODEL_IDS };
