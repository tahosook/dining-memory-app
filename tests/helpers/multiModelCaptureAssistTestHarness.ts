import {
  createEmptyMultiModelPredictions,
  type MultiModelRunResult,
} from '../../src/ai/mealInputAssist';
import type { CaptureReviewState } from '../../src/domain/ai/multiModelAssistTypes';

export function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function createCaptureReview(
  overrides: Partial<CaptureReviewState> = {}
): CaptureReviewState {
  return {
    source: 'camera',
    photoUri: 'file:///tmp/capture-1.jpg',
    width: 1080,
    height: 1440,
    capturedAtMs: 1796870400000,
    mealName: '',
    cuisineType: '',
    notes: '',
    locationName: '',
    isHomemade: false,
    ...overrides,
  };
}

export function createReadyRunResult(): MultiModelRunResult {
  const predictions = createEmptyMultiModelPredictions('success');
  predictions.cooking_method_9class.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: null,
    mealNames: [
      { value: '魚料理', label: '魚料理', confidence: 0.75, source: 'mediapipe-static-image' },
      { value: '煮物', label: '煮物', confidence: 0.2, source: 'mediapipe-static-image' },
    ],
    cuisineTypes: [
      { value: '和食', label: '和食', confidence: 0.75, source: 'mediapipe-static-image' },
    ],
  };
  predictions.universal_dining_23class.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: null,
    mealNames: [
      {
        value: '焼き魚定食',
        label: '焼き魚定食',
        confidence: 0.64,
        source: 'mediapipe-static-image',
      },
      {
        value: '一汁三菜・おうち定食',
        label: '一汁三菜・おうち定食',
        confidence: 0.22,
        source: 'mediapipe-static-image',
      },
    ],
    cuisineTypes: [
      { value: '和食', label: '和食', confidence: 0.64, source: 'mediapipe-static-image' },
    ],
  };
  predictions.personal_dual_dish.derivedScene = '一汁三菜・夕定食';
  predictions.personal_dual_dish.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: {
      value: 'お味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。',
      label: 'お味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。',
      confidence: 0.68,
      source: 'mediapipe-static-image',
    },
    mealNames: [
      {
        value: '焼き魚定食',
        label: '焼き魚定食',
        confidence: 0.68,
        source: 'mediapipe-static-image',
      },
      {
        value: 'お味噌汁',
        label: 'お味噌汁',
        confidence: 0.35,
        source: 'mediapipe-static-image',
      },
    ],
    cuisineTypes: [
      { value: '洋食', label: '洋食', confidence: 0.68, source: 'mediapipe-static-image' },
    ],
  };
  return {
    photoTimestampMs: 1796870400000,
    totalLatencyMs: 55,
    usedBatchNativeMethod: true,
    predictions,
  };
}
