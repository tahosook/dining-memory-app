import ImageResizer from '@bam.tech/react-native-image-resizer';
import { deleteAsync } from 'expo-file-system/legacy';
import { NativeModules, Platform } from 'react-native';
import {
  createEmptyGeminiPredictionEntry,
  getMultiModelBridgeAvailability,
  prewarmMultiModelMealInputAssist,
  runGeminiComparisonCandidate,
  runMultiModelMealInputAssist,
} from '../src/ai/mealInputAssist';

jest.mock('@bam.tech/react-native-image-resizer', () => ({
  __esModule: true,
  default: {
    createResizedImage: jest.fn(),
  },
}));

jest.mock('expo-file-system/legacy', () => ({
  deleteAsync: jest.fn(),
}));

describe('multiModelMealAssistRunner', () => {
  const originalPlatformOs = Platform.OS;
  const originalNativeModule = NativeModules.MediaPipeMealInputAssist;
  let consoleWarnSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    (ImageResizer.createResizedImage as jest.Mock).mockResolvedValue({
      path: '/tmp/resized-multi.jpg',
      uri: 'file:///tmp/resized-multi.jpg',
      width: 768,
      height: 1024,
      name: 'resized-multi.jpg',
      size: 12000,
    });
    (deleteAsync as jest.Mock).mockResolvedValue(undefined);
  });

  afterEach(() => {
    consoleWarnSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: originalPlatformOs,
    });
    NativeModules.MediaPipeMealInputAssist = originalNativeModule;
  });

  test('reports runtime_unavailable on non-Android platforms or when bridge is missing', () => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'ios',
    });
    expect(getMultiModelBridgeAvailability()).toEqual(
      expect.objectContaining({
        kind: 'unavailable',
        code: 'runtime_unavailable',
      })
    );

    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    NativeModules.MediaPipeMealInputAssist = undefined;
    expect(getMultiModelBridgeAvailability()).toEqual(
      expect.objectContaining({
        kind: 'unavailable',
        code: 'runtime_unavailable',
      })
    );
  });

  test('executes batch classifyStaticImageWithModels once with one shared resized image and normalizes all 3 models', async () => {
    const classifyBatch = jest.fn().mockResolvedValue({
      photoUri: 'file:///tmp/resized-multi.jpg',
      totalLatencyMs: 64.5,
      results: {
        cooking_method_9class: {
          status: 'success',
          latencyMs: 16.2,
          result: {
            photoUri: 'file:///tmp/resized-multi.jpg',
            categories: [
              { label: 'fish_dish', score: 0.654321 },
              { label: 'simmered_dish', score: 0.2 },
            ],
          },
        },
        universal_dining_23class: {
          status: 'success',
          latencyMs: 22.1,
          result: {
            photoUri: 'file:///tmp/resized-multi.jpg',
            categories: [
              { label: 'teishoku_fish', score: 0.58 },
              { label: 'teishoku_general_multi_dish', score: 0.14 },
            ],
          },
        },
        personal_main_dish: {
          status: 'success',
          latencyMs: 12.0,
          result: {
            photoUri: 'file:///tmp/resized-multi.jpg',
            categories: [{ label: 'main_grilled_fish', score: 0.62 }],
          },
        },
        personal_side_dish: {
          status: 'success',
          latencyMs: 14.2,
          result: {
            photoUri: 'file:///tmp/resized-multi.jpg',
            categories: [
              { label: 'side_miso_soup', score: 0.34 },
              { label: 'side_salad_greens', score: 0.22 },
            ],
          },
        },
      },
    });
    NativeModules.MediaPipeMealInputAssist = {
      classifyStaticImageWithModels: classifyBatch,
    };

    const capturedAtMs = new Date(2026, 11, 10, 19, 30, 0).getTime();
    const runResult = await runMultiModelMealInputAssist(
      { photoUri: 'file:///tmp/original-capture.jpg' },
      { capturedAtMs }
    );

    expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(1);
    expect(classifyBatch).toHaveBeenCalledTimes(1);
    expect(classifyBatch).toHaveBeenCalledWith('file:///tmp/resized-multi.jpg', [
      'cooking_method_9class',
      'universal_dining_23class',
      'personal_main_dish',
      'personal_side_dish',
    ]);
    expect(deleteAsync).toHaveBeenCalledTimes(1);
    expect(deleteAsync).toHaveBeenCalledWith('file:///tmp/resized-multi.jpg', {
      idempotent: true,
    });

    expect(runResult.usedBatchNativeMethod).toBe(true);
    expect(runResult.totalLatencyMs).toBe(64.5);

    expect(runResult.predictions.cooking_method_9class.status).toBe('success');
    expect(runResult.predictions.cooking_method_9class.suggestions.mealNames[0].value).toBe(
      '魚料理'
    );
    expect(runResult.predictions.cooking_method_9class.suggestions.noteDraft?.value).toBe(
      '魚料理を中心とした和食の一品です。'
    );
    expect(runResult.predictions.cooking_method_9class.topRawLabels).toEqual([
      { label: 'fish_dish', score: 0.6543 },
      { label: 'simmered_dish', score: 0.2 },
    ]);

    expect(runResult.predictions.universal_dining_23class.status).toBe('success');
    expect(runResult.predictions.universal_dining_23class.suggestions.mealNames[0].value).toBe(
      '焼き魚定食'
    );
    expect(runResult.predictions.universal_dining_23class.suggestions.noteDraft?.value).toBe(
      '焼き魚定食を中心とした和食の一品です。'
    );

    expect(runResult.predictions.personal_dual_dish.status).toBe('success');
    expect(runResult.predictions.personal_dual_dish.derivedScene).toBe('一汁三菜・夕定食');
    expect(runResult.predictions.personal_dual_dish.suggestions.noteDraft?.value).toBe(
      'お味噌汁とサラダがついた焼き魚。一汁三菜・夕定食スタイルのごはんです。'
    );
    expect(runResult.predictions.personal_dual_dish.topRawLabels).toEqual({
      main: [{ label: 'main_grilled_fish', score: 0.62 }],
      side: [
        { label: 'side_miso_soup', score: 0.34 },
        { label: 'side_salad_greens', score: 0.22 },
      ],
    });
  });

  test('isolates partial failures and missing dual-dish submodels in batch mode', async () => {
    NativeModules.MediaPipeMealInputAssist = {
      classifyStaticImageWithModels: jest.fn().mockResolvedValue({
        photoUri: 'file:///tmp/resized-multi.jpg',
        totalLatencyMs: 30,
        results: {
          cooking_method_9class: {
            status: 'success',
            latencyMs: 12,
            result: {
              photoUri: 'file:///tmp/resized-multi.jpg',
              categories: [{ label: 'curry_rice', score: 0.8 }],
            },
          },
          universal_dining_23class: {
            status: 'error',
            latencyMs: 8,
            errorCode: 'E_CLASSIFICATION_FAILED',
            errorMessage: 'Inference error',
          },
          personal_main_dish: {
            status: 'success',
            latencyMs: 10,
            result: {
              photoUri: 'file:///tmp/resized-multi.jpg',
              categories: [{ label: 'main_curry_hayashi', score: 0.7 }],
            },
          },
          personal_side_dish: {
            status: 'error',
            latencyMs: 0.5,
            errorCode: 'E_MODEL_MISSING',
            errorMessage:
              'MediaPipe meal input assist model file が見つかりません: /files/ai-models/personal_side_dish.task',
          },
        },
      }),
    };

    const runResult = await runMultiModelMealInputAssist({
      photoUri: 'file:///tmp/original-capture.jpg',
    });

    expect(runResult.predictions.cooking_method_9class.status).toBe('success');
    expect(runResult.predictions.cooking_method_9class.suggestions.mealNames[0].value).toBe(
      'カレーライス'
    );
    expect(runResult.predictions.universal_dining_23class.status).toBe('error');
    expect(runResult.predictions.universal_dining_23class.errorCode).toBe(
      'E_CLASSIFICATION_FAILED'
    );
    expect(runResult.predictions.personal_dual_dish.status).toBe('not_installed');
    expect(runResult.predictions.personal_dual_dish.errorCode).toBe('E_MODEL_MISSING');
  });

  test('falls back to sequential classifyStaticImageWithModel when batch method is missing', async () => {
    const classifyWithModel = jest
      .fn()
      .mockImplementation(async (_uri: string, modelId: string) => {
        if (modelId === 'universal_dining_23class') {
          const err = new Error('Missing universal model') as Error & { code?: string };
          err.code = 'E_MODEL_MISSING';
          throw err;
        }
        return {
          photoUri: 'file:///tmp/resized-multi.jpg',
          categories:
            modelId === 'cooking_method_9class'
              ? [{ label: 'noodles', score: 0.7 }]
              : modelId === 'personal_main_dish'
                ? [{ label: 'main_ramen', score: 0.65 }]
                : [{ label: 'side_none', score: 0.9 }],
        };
      });
    NativeModules.MediaPipeMealInputAssist = {
      classifyStaticImageWithModel: classifyWithModel,
    };

    const runResult = await runMultiModelMealInputAssist({
      photoUri: 'file:///tmp/original-capture.jpg',
    });

    expect(runResult.usedBatchNativeMethod).toBe(false);
    expect(classifyWithModel).toHaveBeenCalledTimes(4);
    expect(runResult.predictions.cooking_method_9class.status).toBe('success');
    expect(runResult.predictions.cooking_method_9class.suggestions.mealNames[0].value).toBe('麺類');
    expect(runResult.predictions.universal_dining_23class.status).toBe('not_installed');
    expect(runResult.predictions.personal_dual_dish.status).toBe('success');
    expect(runResult.predictions.personal_dual_dish.suggestions.mealNames[0].value).toBe(
      'ラーメン・つけ麺'
    );
    expect(deleteAsync).toHaveBeenCalledTimes(1);
  });

  test('aborts sequential fallback early and cleans up temp photo when generation becomes stale', async () => {
    let callCount = 0;
    const classifyWithModel = jest.fn().mockImplementation(async () => {
      callCount += 1;
      return {
        photoUri: 'file:///tmp/resized-multi.jpg',
        categories: [{ label: 'fish_dish', score: 0.5 }],
      };
    });
    NativeModules.MediaPipeMealInputAssist = {
      classifyStaticImageWithModel: classifyWithModel,
    };

    const runResult = await runMultiModelMealInputAssist(
      { photoUri: 'file:///tmp/original-capture.jpg' },
      { isStale: () => callCount >= 1 }
    );

    expect(classifyWithModel).toHaveBeenCalledTimes(1);
    expect(runResult.predictions.cooking_method_9class.status).toBe('idle');
    expect(deleteAsync).toHaveBeenCalledTimes(1);
  });

  test('cleans up temp photo even if native batch inference rejects', async () => {
    NativeModules.MediaPipeMealInputAssist = {
      classifyStaticImageWithModels: jest.fn().mockRejectedValue(new Error('Photo decode failed')),
    };

    await expect(
      runMultiModelMealInputAssist({ photoUri: 'file:///tmp/original-capture.jpg' })
    ).rejects.toThrow('Photo decode failed');

    expect(deleteAsync).toHaveBeenCalledTimes(1);
  });

  test('prewarmMultiModelMealInputAssist calls native prewarmModels when available', async () => {
    const prewarmModels = jest.fn().mockResolvedValue({ totalLatencyMs: 50, statuses: {} });
    NativeModules.MediaPipeMealInputAssist = {
      classifyStaticImageWithModels: jest.fn(),
      prewarmModels,
    };

    await prewarmMultiModelMealInputAssist();
    expect(prewarmModels).toHaveBeenCalledWith(null);
  });

  test('runGeminiComparisonCandidate maps success and error outcomes into MultiModelPredictionEntry', async () => {
    const successEntry = await runGeminiComparisonCandidate({
      photoUri: 'file:///tmp/photo.jpg',
      apiKey: 'AIzaSyFakeTestKey',
      classifyFn: async () => ({
        status: 'success',
        modelVersion: 'gemini-3.5-flash-lite',
        latencyMs: 312.44,
        suggestions: {
          source: 'gemini-flash-lite',
          mealNames: [
            {
              value: 'カツカレー',
              label: 'カツカレー',
              confidence: 0.92,
              source: 'gemini-flash-lite',
            },
          ],
          cuisineTypes: [
            {
              value: '洋食',
              label: '洋食',
              confidence: 0.92,
              source: 'gemini-flash-lite',
            },
          ],
          noteDraft: {
            value: 'サクサクのトンカツが乗ったカレー',
            label: 'サクサクのトンカツが乗ったカレー',
            confidence: 0.92,
            source: 'gemini-flash-lite',
          },
        },
      }),
    });

    expect(successEntry.modelId).toBe('gemini_flash_lite');
    expect(successEntry.status).toBe('success');
    expect(successEntry.latencyMs).toBe(312.4);
    expect(successEntry.suggestions.mealNames[0]?.value).toBe('カツカレー');
    expect(successEntry.suggestions.noteDraft?.value).toBe('サクサクのトンカツが乗ったカレー');

    const classifyMock = jest.fn(async () => ({
      status: 'error' as const,
      modelVersion: 'gemini-4-hydrogen',
      latencyMs: 14.2,
      errorCode: 'E_GEMINI_OFFLINE' as const,
      errorMessage: 'オフラインです',
    }));
    const errorEntry = await runGeminiComparisonCandidate({
      photoUri: 'file:///tmp/photo.jpg',
      apiKey: 'AIzaSyFakeTestKey',
      modelId: 'gemini-4-hydrogen',
      classifyFn: classifyMock,
    });
    expect(classifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'gemini-4-hydrogen',
      })
    );
    expect(errorEntry).toMatchObject({
      modelId: 'gemini_flash_lite',
      modelVersion: 'gemini-4-hydrogen',
      status: 'error',
      errorCode: 'E_GEMINI_OFFLINE',
    });

    const idleEntry = createEmptyGeminiPredictionEntry('running', 'gemma-4-31b-it');
    expect(idleEntry).toMatchObject({
      modelId: 'gemini_flash_lite',
      modelVersion: 'gemma-4-31b-it',
      status: 'running',
    });

    const heliumClassifyMock = jest.fn(async () => ({
      status: 'error' as const,
      modelVersion: 'gemini-helium',
      latencyMs: 18.0,
      errorCode: 'E_GEMINI_OFFLINE' as const,
      errorMessage: 'オフラインです',
    }));
    const heliumEntry = await runGeminiComparisonCandidate({
      photoUri: 'file:///tmp/photo.jpg',
      apiKey: 'AIzaSyFakeTestKey',
      modelId: 'gemini-helium',
      classifyFn: heliumClassifyMock,
    });
    expect(heliumClassifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'gemini-helium',
      })
    );
    expect(heliumEntry).toMatchObject({
      modelId: 'gemini_flash_lite',
      modelVersion: 'gemini-helium',
      status: 'error',
      errorCode: 'E_GEMINI_OFFLINE',
    });
  });
});
