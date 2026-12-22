jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///documents/',
  getInfoAsync: jest.fn(),
}));

import { NativeModules, Platform } from 'react-native';
import {
  getMediaPipeMultiModelAvailability,
  getMediaPipeStaticImageAvailability,
  normalizeMealInputAssistResult,
} from '../src/ai/mealInputAssist';

describe('MediaPipe static-image availability', () => {
  beforeEach(() => {
    jest.restoreAllMocks();

    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });

    NativeModules.PlatformConstants = {};
  });

  test('returns runtime_unavailable for mediapipe static-image mode when the Android bridge is missing', async () => {
    NativeModules.MediaPipeMealInputAssist = undefined;

    await expect(getMediaPipeStaticImageAvailability()).resolves.toEqual({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'runtime_unavailable',
      reason:
        'この build には MediaPipe static-image classifier bridge がまだ組み込まれていません。',
    });
  });

  test('returns model_unavailable for mediapipe static-image mode when the bundled asset is missing', async () => {
    NativeModules.MediaPipeMealInputAssist = {
      getClassifierStatus: jest.fn().mockResolvedValue({
        kind: 'unavailable',
        reason:
          'MediaPipe meal input assist model asset が見つかりません: mediapipe/meal-input-assist.task',
      }),
      classifyStaticImage: jest.fn(),
    };

    await expect(getMediaPipeStaticImageAvailability()).resolves.toEqual({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'model_unavailable',
      reason:
        'MediaPipe meal input assist model asset が見つかりません: mediapipe/meal-input-assist.task',
    });
    expect(NativeModules.MediaPipeMealInputAssist.getClassifierStatus).toHaveBeenCalledTimes(1);
    expect(NativeModules.MediaPipeMealInputAssist.classifyStaticImage).not.toHaveBeenCalled();
  });

  test('returns model_unavailable for mediapipe static-image mode when the local model file is missing', async () => {
    NativeModules.MediaPipeMealInputAssist = {
      getClassifierStatus: jest.fn().mockResolvedValue({
        kind: 'unavailable',
        reason:
          'MediaPipe meal input assist model file が見つかりません: /data/user/0/app/files/ai-models/meal-input-assist.task',
      }),
      classifyStaticImage: jest.fn(),
    };

    await expect(getMediaPipeStaticImageAvailability()).resolves.toEqual({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'model_unavailable',
      reason:
        'MediaPipe meal input assist model file が見つかりません: /data/user/0/app/files/ai-models/meal-input-assist.task',
    });
    expect(NativeModules.MediaPipeMealInputAssist.getClassifierStatus).toHaveBeenCalledTimes(1);
    expect(NativeModules.MediaPipeMealInputAssist.classifyStaticImage).not.toHaveBeenCalled();
  });

  test('normalizes MediaPipe static-image raw results through the existing provider contract without leaking raw metadata', async () => {
    NativeModules.MediaPipeMealInputAssist = {
      getClassifierStatus: jest.fn().mockResolvedValue({
        kind: 'ready',
      }),
      classifyStaticImage: jest.fn().mockResolvedValue({
        photoUri: 'file:///tmp/mock-meal.jpg',
        categories: [
          { label: 'sushi', score: 0.87, index: 1, displayName: 'Sushi' },
          { label: 'drink', score: 0.31, index: 2, displayName: 'Drink' },
        ],
        classifierName: 'food-classifier',
        modelVersion: '2026.04',
      }),
    };

    const availability = await getMediaPipeStaticImageAvailability();

    expect(availability).toEqual(
      expect.objectContaining({
        kind: 'ready',
        mode: 'mediapipe-static-image',
        description: 'MediaPipe static-image meal input assist provider',
      })
    );

    if (availability.kind !== 'ready') {
      throw new Error('Expected MediaPipe static-image availability to be ready.');
    }

    const rawResult = await availability.provider.suggest({
      photoUri: 'file:///tmp/mock-meal.jpg',
      mealName: '',
      cuisineType: '',
      notes: '',
      locationName: '',
      isHomemade: false,
    });
    const normalized = normalizeMealInputAssistResult(rawResult);

    expect(NativeModules.MediaPipeMealInputAssist.getClassifierStatus).toHaveBeenCalledTimes(1);
    expect(NativeModules.MediaPipeMealInputAssist.classifyStaticImage).toHaveBeenCalledWith(
      'file:///tmp/mock-meal.jpg'
    );
    expect(rawResult).toEqual({
      source: 'mediapipe-static-image',
      mealNames: [
        { value: '寿司', confidence: 0.87 },
        { value: '飲み物', confidence: 0.31 },
      ],
      cuisineTypes: [{ value: '和食', confidence: 0.87 }],
      noteDraft: { value: '寿司を中心とした和食の一品です。', confidence: 0.87 },
    });
    expect(rawResult).not.toEqual(
      expect.objectContaining({
        classifierName: expect.anything(),
        modelVersion: expect.anything(),
        categories: expect.anything(),
      })
    );
    expect(normalized.source).toBe('mediapipe-static-image');
    expect(normalized.mealNames.map(candidate => candidate.value)).toEqual(['寿司', '飲み物']);
    expect(normalized.cuisineTypes.map(candidate => candidate.value)).toEqual(['和食']);
    expect(normalized.noteDraft?.value).toBe('寿司を中心とした和食の一品です。');
  });

  test('routes to model-specific native bridge methods when modelId is provided', async () => {
    const getStatusForModel = jest.fn().mockResolvedValue({ kind: 'ready' });
    const classifyWithModel = jest.fn().mockResolvedValue({
      photoUri: 'file:///tmp/mock-scene.jpg',
      categories: [{ label: 'curry_rice', score: 0.92 }],
      classifierName: 'universal-dining-classifier',
      modelVersion: 'universal_dining_23class',
    });
    NativeModules.MediaPipeMealInputAssist = {
      getClassifierStatusForModel: getStatusForModel,
      classifyStaticImageWithModel: classifyWithModel,
      getClassifierStatus: jest.fn(),
      classifyStaticImage: jest.fn(),
    };

    const availability = await getMediaPipeStaticImageAvailability('universal_dining_23class');

    expect(availability.kind).toBe('ready');
    if (availability.kind !== 'ready') {
      throw new Error('Expected ready availability');
    }

    expect(availability.description).toContain('定番料理');
    expect(getStatusForModel).toHaveBeenCalledWith('universal_dining_23class');

    const rawResult = await availability.provider.suggest({
      photoUri: 'file:///tmp/mock-scene.jpg',
      mealName: '',
      cuisineType: '',
      notes: '',
      locationName: '',
      isHomemade: true,
    });

    expect(classifyWithModel).toHaveBeenCalledWith(
      'file:///tmp/mock-scene.jpg',
      'universal_dining_23class'
    );
    expect(rawResult.mealNames).toEqual([{ value: 'カレーライス', confidence: 0.92 }]);
  });
});

describe('MediaPipe multi-model availability', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    NativeModules.PlatformConstants = {};
  });

  test('returns runtime_unavailable on non-Android platforms', async () => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'ios',
    });

    await expect(getMediaPipeMultiModelAvailability()).resolves.toEqual({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'runtime_unavailable',
      reason:
        'MediaPipe static-image classifier は Android native bridge が必要なため、この platform ではまだ利用できません。',
    });
  });

  test('returns ready when at least one of the 3 local models is ready', async () => {
    const getStatusForModel = jest.fn(async (modelId: string) => {
      if (modelId === 'universal_dining_23class') {
        return { kind: 'ready' };
      }
      return {
        kind: 'unavailable',
        reason: `MediaPipe meal input assist model file が見つかりません: ${modelId}.task`,
      };
    });
    NativeModules.MediaPipeMealInputAssist = {
      getClassifierStatusForModel: getStatusForModel,
      classifyStaticImageWithModels: jest.fn(),
    };

    await expect(getMediaPipeMultiModelAvailability()).resolves.toEqual({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      readyModelIds: ['universal_dining_23class'],
    });
  });

  test('returns unavailable when all 3 local models are missing or dual model is partial', async () => {
    const getStatusForModel = jest.fn(async (modelId: string) => {
      if (modelId === 'personal_main_dish') {
        return { kind: 'ready' };
      }
      return {
        kind: 'unavailable',
        reason: `MediaPipe meal input assist model file が見つかりません: ${modelId}.task`,
      };
    });
    NativeModules.MediaPipeMealInputAssist = {
      getClassifierStatusForModel: getStatusForModel,
      classifyStaticImageWithModels: jest.fn(),
    };

    await expect(getMediaPipeMultiModelAvailability()).resolves.toEqual({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'model_unavailable',
      reason: 'MediaPipe meal input assist model file が見つかりません: cooking_method_9class.task',
    });
  });

  test('returns runtime_unavailable when the Android bridge is missing', async () => {
    NativeModules.MediaPipeMealInputAssist = undefined;

    await expect(getMediaPipeMultiModelAvailability()).resolves.toEqual({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'runtime_unavailable',
      reason:
        'この build には MediaPipe static-image classifier bridge がまだ組み込まれていません。',
    });
  });
});
