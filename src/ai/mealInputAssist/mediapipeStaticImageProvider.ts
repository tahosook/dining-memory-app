import { Platform } from 'react-native';
import {
  DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID,
  MEDIAPIPE_CLASSIFIER_MODEL_IDS,
  PERSONAL_DUAL_DISH_SUBMODEL_IDS,
} from '../../domain/ai/mediapipeModelIds';
import { normalizeMediaPipeStaticImageResult } from './mediapipeStaticImageNormalizer';
import { MEDIAPIPE_CLASSIFIER_MODELS } from './modelConfig';
import { AppSettingsService } from '../../database/services/AppSettingsService';
import {
  getMediaPipeMealInputAssistNativeModule,
  type MediaPipeMealInputAssistNativeModule,
  type MediaPipeStaticImageClassifier,
  type MediaPipeStaticImageClassifierStatus,
  type MediaPipeStaticImageRawResult,
} from './mediapipeStaticImageTypes';
import type {
  MealInputAssistProvider,
  MealInputAssistProviderResult,
  MealInputAssistRequest,
  MealInputAssistRuntimeAvailability,
  MealInputAssistRuntimeUnavailableCode,
  MediaPipeClassifierModelId,
} from './types';

const MEDIAPIPE_STATIC_IMAGE_MODE = 'mediapipe-static-image' as const;
const MEDIAPIPE_MODEL_MISSING_ASSET_REASON_PREFIX =
  'MediaPipe meal input assist model asset が見つかりません:';
const MEDIAPIPE_MODEL_MISSING_FILE_REASON_PREFIX =
  'MediaPipe meal input assist model file が見つかりません:';

export { getMediaPipeMealInputAssistNativeModule, type MediaPipeMealInputAssistNativeModule };

function createUnavailableAvailability(
  code: MealInputAssistRuntimeUnavailableCode,
  reason: string
): Extract<MealInputAssistRuntimeAvailability, { kind: 'unavailable' }> {
  return {
    kind: 'unavailable',
    mode: MEDIAPIPE_STATIC_IMAGE_MODE,
    code,
    reason,
  };
}

function getUnsupportedPlatformReason() {
  return 'MediaPipe static-image classifier は Android native bridge が必要なため、この platform ではまだ利用できません。';
}

function getMissingBridgeReason() {
  return 'この build には MediaPipe static-image classifier bridge がまだ組み込まれていません。';
}

function getUnavailableCode(status: MediaPipeStaticImageClassifierStatus) {
  if (
    status.reason?.startsWith(MEDIAPIPE_MODEL_MISSING_ASSET_REASON_PREFIX) ||
    status.reason?.startsWith(MEDIAPIPE_MODEL_MISSING_FILE_REASON_PREFIX)
  ) {
    return 'model_unavailable' as const;
  }

  return 'runtime_unavailable' as const;
}

export class MediaPipeStaticImageNativeModuleClassifier implements MediaPipeStaticImageClassifier {
  constructor(
    private readonly nativeModule: Pick<
      MediaPipeMealInputAssistNativeModule,
      'classifyStaticImage' | 'classifyStaticImageWithModel'
    >,
    private readonly modelId?: MediaPipeClassifierModelId
  ) {}

  async classifyStaticImage(photoUri: string): Promise<MediaPipeStaticImageRawResult> {
    const activeModelId =
      this.modelId ??
      (await AppSettingsService.getMediaPipeClassifierModelId?.().catch(() => null)) ??
      DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID;
    const modelMeta = MEDIAPIPE_CLASSIFIER_MODELS[activeModelId];

    if (modelMeta?.isDual) {
      if (typeof this.nativeModule.classifyStaticImageWithModel === 'function') {
        const mainResult = await this.nativeModule.classifyStaticImageWithModel(
          photoUri,
          PERSONAL_DUAL_DISH_SUBMODEL_IDS.main
        );
        const sideResult = await this.nativeModule.classifyStaticImageWithModel(
          photoUri,
          PERSONAL_DUAL_DISH_SUBMODEL_IDS.side
        );
        return {
          photoUri,
          categories: [...(mainResult?.categories ?? []), ...(sideResult?.categories ?? [])],
          classifierName: 'personal-dual-dish-classifier',
          modelVersion: modelMeta.version,
          timestamp: Date.now(),
        };
      }
    }

    if (typeof this.nativeModule.classifyStaticImageWithModel === 'function') {
      return this.nativeModule.classifyStaticImageWithModel(photoUri, activeModelId);
    }
    if (typeof this.nativeModule.classifyStaticImage === 'function') {
      return this.nativeModule.classifyStaticImage(photoUri);
    }
    throw new Error('classifyStaticImage is not available on native module.');
  }
}

export class MediaPipeStaticImageMealInputAssistProvider implements MealInputAssistProvider {
  constructor(private readonly classifier: MediaPipeStaticImageClassifier) {}

  async suggest(request: MealInputAssistRequest): Promise<MealInputAssistProviderResult> {
    const rawResult = await this.classifier.classifyStaticImage(request.photoUri);
    const normalizedResult = normalizeMediaPipeStaticImageResult(rawResult);
    return normalizedResult.providerResult;
  }
}

export type MediaPipeMultiModelAvailability =
  | {
      kind: 'ready';
      mode: typeof MEDIAPIPE_STATIC_IMAGE_MODE;
      readyModelIds: MediaPipeClassifierModelId[];
    }
  | {
      kind: 'unavailable';
      mode: typeof MEDIAPIPE_STATIC_IMAGE_MODE;
      code: MealInputAssistRuntimeUnavailableCode;
      reason: string;
    };

async function checkSingleModelClassifierStatus(
  nativeModule: MediaPipeMealInputAssistNativeModule,
  modelId: MediaPipeClassifierModelId
): Promise<
  | { kind: 'ready' }
  | { kind: 'unavailable'; code: MealInputAssistRuntimeUnavailableCode; reason: string }
> {
  const modelMeta = MEDIAPIPE_CLASSIFIER_MODELS[modelId];
  try {
    if (modelMeta?.isDual) {
      if (typeof nativeModule.getClassifierStatusForModel !== 'function') {
        return {
          kind: 'unavailable',
          code: 'runtime_unavailable',
          reason: getMissingBridgeReason(),
        };
      }
      const [statusMain, statusSide] = await Promise.all([
        nativeModule.getClassifierStatusForModel(PERSONAL_DUAL_DISH_SUBMODEL_IDS.main),
        nativeModule.getClassifierStatusForModel(PERSONAL_DUAL_DISH_SUBMODEL_IDS.side),
      ]);
      if (statusMain.kind === 'unavailable') {
        return {
          kind: 'unavailable',
          code: getUnavailableCode(statusMain),
          reason: statusMain.reason ?? getMissingBridgeReason(),
        };
      }
      if (statusSide.kind === 'unavailable') {
        return {
          kind: 'unavailable',
          code: getUnavailableCode(statusSide),
          reason: statusSide.reason ?? getMissingBridgeReason(),
        };
      }
      return { kind: 'ready' };
    }

    const classifierStatus =
      typeof nativeModule.getClassifierStatusForModel === 'function'
        ? await nativeModule.getClassifierStatusForModel(modelId)
        : modelId === DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID &&
            typeof nativeModule.getClassifierStatus === 'function'
          ? await nativeModule.getClassifierStatus()
          : { kind: 'unavailable' as const, reason: getMissingBridgeReason() };

    if (classifierStatus.kind === 'unavailable') {
      return {
        kind: 'unavailable',
        code: getUnavailableCode(classifierStatus),
        reason: classifierStatus.reason ?? getMissingBridgeReason(),
      };
    }
    return { kind: 'ready' };
  } catch {
    return {
      kind: 'unavailable',
      code: 'runtime_unavailable',
      reason: '端末内モデルの利用状態を確認できませんでした。',
    };
  }
}

/**
 * Checks MediaPipe multi-model availability independently of the legacy single-model selection key.
 * Returns `ready` when the Android native bridge is present and at least one of the 3 local models is ready.
 */
export async function getMediaPipeMultiModelAvailability(): Promise<MediaPipeMultiModelAvailability> {
  if (Platform.OS !== 'android') {
    return createUnavailableAvailability('runtime_unavailable', getUnsupportedPlatformReason());
  }

  const nativeModule = getMediaPipeMealInputAssistNativeModule();
  if (
    !nativeModule ||
    (typeof nativeModule.classifyStaticImageWithModels !== 'function' &&
      typeof nativeModule.classifyStaticImageWithModel !== 'function' &&
      typeof nativeModule.classifyStaticImage !== 'function') ||
    (typeof nativeModule.getClassifierStatusForModel !== 'function' &&
      typeof nativeModule.getClassifierStatus !== 'function')
  ) {
    return createUnavailableAvailability('runtime_unavailable', getMissingBridgeReason());
  }

  const outcomes = await Promise.all(
    MEDIAPIPE_CLASSIFIER_MODEL_IDS.map(async modelId => ({
      modelId,
      status: await checkSingleModelClassifierStatus(nativeModule, modelId),
    }))
  );

  const readyModelIds = outcomes
    .filter(outcome => outcome.status.kind === 'ready')
    .map(outcome => outcome.modelId);

  if (readyModelIds.length > 0) {
    return {
      kind: 'ready',
      mode: MEDIAPIPE_STATIC_IMAGE_MODE,
      readyModelIds,
    };
  }

  const firstUnavailable = outcomes
    .map(outcome => outcome.status)
    .find(
      (
        status
      ): status is {
        kind: 'unavailable';
        code: MealInputAssistRuntimeUnavailableCode;
        reason: string;
      } => status.kind === 'unavailable'
    );

  return createUnavailableAvailability(
    firstUnavailable?.code ?? 'runtime_unavailable',
    firstUnavailable?.reason ?? getMissingBridgeReason()
  );
}

export async function getMediaPipeStaticImageAvailability(
  modelId?: MediaPipeClassifierModelId
): Promise<MealInputAssistRuntimeAvailability> {
  if (Platform.OS !== 'android') {
    return createUnavailableAvailability('runtime_unavailable', getUnsupportedPlatformReason());
  }

  const nativeModule = getMediaPipeMealInputAssistNativeModule();
  if (
    !nativeModule ||
    (typeof nativeModule.classifyStaticImage !== 'function' &&
      typeof nativeModule.classifyStaticImageWithModel !== 'function') ||
    (typeof nativeModule.getClassifierStatus !== 'function' &&
      typeof nativeModule.getClassifierStatusForModel !== 'function')
  ) {
    return createUnavailableAvailability('runtime_unavailable', getMissingBridgeReason());
  }

  const resolvedModelId: MediaPipeClassifierModelId =
    modelId ??
    (await AppSettingsService.getMediaPipeClassifierModelId?.().catch(() => null)) ??
    DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID;
  const resolvedModelMeta = MEDIAPIPE_CLASSIFIER_MODELS[resolvedModelId];

  if (resolvedModelMeta?.isDual) {
    if (typeof nativeModule.getClassifierStatusForModel === 'function') {
      const [statusMain, statusSide] = await Promise.all([
        nativeModule.getClassifierStatusForModel(PERSONAL_DUAL_DISH_SUBMODEL_IDS.main),
        nativeModule.getClassifierStatusForModel(PERSONAL_DUAL_DISH_SUBMODEL_IDS.side),
      ]);
      if (statusMain.kind === 'unavailable') {
        return createUnavailableAvailability(
          getUnavailableCode(statusMain),
          statusMain.reason ?? getMissingBridgeReason()
        );
      }
      if (statusSide.kind === 'unavailable') {
        return createUnavailableAvailability(
          getUnavailableCode(statusSide),
          statusSide.reason ?? getMissingBridgeReason()
        );
      }
    }
  } else {
    const classifierStatus =
      typeof nativeModule.getClassifierStatusForModel === 'function'
        ? await nativeModule.getClassifierStatusForModel(resolvedModelId)
        : typeof nativeModule.getClassifierStatus === 'function'
          ? await nativeModule.getClassifierStatus()
          : { kind: 'unavailable' as const, reason: getMissingBridgeReason() };

    if (classifierStatus.kind === 'unavailable') {
      return createUnavailableAvailability(
        getUnavailableCode(classifierStatus),
        classifierStatus.reason ?? getMissingBridgeReason()
      );
    }
  }

  const description =
    resolvedModelId === DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID
      ? 'MediaPipe static-image meal input assist provider'
      : `MediaPipe static-image meal input assist provider (${resolvedModelMeta?.label ?? resolvedModelId})`;

  return {
    kind: 'ready',
    mode: MEDIAPIPE_STATIC_IMAGE_MODE,
    description,

    provider: new MediaPipeStaticImageMealInputAssistProvider(
      new MediaPipeStaticImageNativeModuleClassifier(nativeModule, modelId)
    ),
  };
}
