import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import {
  createEmptyGeminiPredictionEntry,
  createEmptyMultiModelPredictions,
  runGeminiComparisonCandidate,
  runMultiModelMealInputAssist,
  type MultiModelRunResult,
} from '../src/ai/mealInputAssist/multiModelMealAssistRunner';
import { AppSettingsService } from '../src/database/services/AppSettingsService';
import { aiComparisonLogRepository } from '../src/database/services/aiComparisonLogRepository';
import { geminiAssistConfigStore } from '../src/database/services/geminiAssistConfigStore';
import { MealService } from '../src/database/services/MealService';
import { useMealDetailEdit } from '../src/hooks/mealDetail/useMealDetailEdit';
import { requestMealThumbnail } from '../src/media/mealThumbnail';
import type { Meal } from '../src/types/MealTypes';
import { rotateMealPhotoClockwise } from '../src/utils/mealPhotoRotation';

jest.mock('../src/database/services/MealService', () => ({
  MealService: {
    updateMeal: jest.fn(),
  },
}));

jest.mock('../src/database/services/AppSettingsService', () => ({
  AppSettingsService: {
    getAiInputAssistEnabled: jest.fn(),
  },
}));

jest.mock('../src/database/services/aiComparisonLogRepository', () => ({
  aiComparisonLogRepository: {
    upsertEditComparisonLogBestEffort: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../src/database/services/geminiAssistConfigStore', () => ({
  geminiAssistConfigStore: {
    getConfig: jest.fn(),
  },
}));

jest.mock('../src/utils/mealPhotoRotation', () => ({
  deleteMealPhotoFileIfSafe: jest.fn().mockResolvedValue(undefined),
  rotateMealPhotoClockwise: jest.fn(),
}));

jest.mock('../src/media/mealThumbnail', () => ({
  requestMealThumbnail: jest.fn(),
}));

jest.mock('../src/ai/mealInputAssist/multiModelMealAssistRunner', () => {
  const actual = jest.requireActual('../src/ai/mealInputAssist/multiModelMealAssistRunner');
  return {
    ...actual,
    getMultiModelBridgeAvailability: jest.fn(() => ({ kind: 'ready' })),
    runMultiModelMealInputAssist: jest.fn(),
    runGeminiComparisonCandidate: jest.fn(),
  };
});

function createSampleMeal(overrides: Partial<Meal> = {}): Meal {
  return {
    id: 'meal-edit-1',
    uuid: 'meal-edit-1',
    meal_name: '手入力カレー',
    meal_datetime: 1733800000000,
    is_homemade: true,
    photo_path: 'file:///docs/meal-edit-1.jpg',
    photo_thumbnail_path: 'file:///docs/meal-edit-1-thumb.jpg',
    location_name: '自宅',
    cuisine_type: '洋食',
    notes: '既存の手入力メモ',
    cooking_level: 'daily',
    is_deleted: false,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

function createReadyRunResult(): MultiModelRunResult {
  const predictions = createEmptyMultiModelPredictions('success');
  predictions.cooking_method_9class.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: null,
    mealNames: [
      {
        value: 'カレーライス',
        label: 'カレーライス',
        confidence: 0.9,
        source: 'mediapipe-static-image',
      },
    ],
    cuisineTypes: [
      { value: '洋食', label: '洋食', confidence: 0.9, source: 'mediapipe-static-image' },
    ],
  };
  predictions.personal_dual_dish.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: {
      value: '主菜: 焼き鮭 / 副菜: 味噌汁',
      label: '主菜: 焼き鮭 / 副菜: 味噌汁',
      confidence: 0.85,
      source: 'mediapipe-static-image',
    },
    mealNames: [
      {
        value: '焼き魚定食',
        label: '焼き魚定食',
        confidence: 0.85,
        source: 'mediapipe-static-image',
      },
    ],
    cuisineTypes: [
      { value: '和食', label: '和食', confidence: 0.85, source: 'mediapipe-static-image' },
    ],
  };
  return {
    photoTimestampMs: 1733800000000,
    totalLatencyMs: 50,
    usedBatchNativeMethod: true,
    predictions,
  };
}

describe('useMealDetailEdit + 3-model integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(true);
    (geminiAssistConfigStore.getConfig as jest.Mock).mockResolvedValue({
      enabled: false,
      apiKey: null,
    });
    (runMultiModelMealInputAssist as jest.Mock).mockResolvedValue(createReadyRunResult());
    (rotateMealPhotoClockwise as jest.Mock).mockResolvedValue(
      'file:///docs/meal-edit-1-rotated.jpg'
    );
    (MealService.updateMeal as jest.Mock).mockImplementation(
      async (_id: string, updates: Partial<Meal>) =>
        createSampleMeal({
          ...updates,
        })
    );
  });

  function renderUseMealDetailEdit(initialMeal: Meal = createSampleMeal()) {
    return renderHook(() => {
      const [meals, setMeals] = useState<Meal[]>([initialMeal]);
      const [, setShareText] = useState('');
      const meal = meals[0];
      const edit = useMealDetailEdit({
        meal,
        photoUri: meal.photo_path,
        currentIndex: 0,
        isMountedRef: { current: true },
        shareComposerVisible: false,
        setDetailMeals: setMeals,
        setShareText,
      });
      return { meal, ...edit };
    });
  }

  test('does not run inference on modal open, protects existing fields on adoptModel, restores pre-chip value on selectNone, and resets on photo rotation', async () => {
    const { result } = renderUseMealDetailEdit();

    act(() => {
      result.current.openEditModal();
    });

    await waitFor(() => {
      expect(AppSettingsService.getAiInputAssistEnabled).toHaveBeenCalledTimes(1);
    });
    expect(runMultiModelMealInputAssist).not.toHaveBeenCalled();
    expect(result.current.editAiAssist.hasRun).toBe(false);

    await act(async () => {
      await result.current.editAiAssist.onRun?.();
    });

    expect(runMultiModelMealInputAssist).toHaveBeenCalledTimes(1);
    expect(result.current.editAiAssist.hasRun).toBe(true);

    // Adopt personal_dual_dish -> existing mealName, cuisineType, and notes are protected
    act(() => {
      result.current.editAiAssist.onAdoptModel('personal_dual_dish');
    });

    expect(result.current.editDraft.mealName).toBe('手入力カレー');
    expect(result.current.editDraft.cuisineType).toBe('洋食');
    expect(result.current.editDraft.notes).toBe('既存の手入力メモ');
    expect(result.current.editAiAssist.noteDraftSkippedManual).toBe(true);

    // Explicit chip selection changes mealName, then selectNone restores original mealName
    const chip =
      result.current.editAiAssist.predictions.personal_dual_dish.suggestions.mealNames[0];
    act(() => {
      result.current.editAiAssist.onSelectMealNameChip(chip, 1);
    });
    expect(result.current.editDraft.mealName).toBe('焼き魚定食');

    act(() => {
      result.current.editAiAssist.onSelectNone();
    });
    expect(result.current.editDraft.mealName).toBe('手入力カレー');

    // Photo rotation resets AI results and does not trigger automatic re-inference
    await act(async () => {
      await result.current.rotatePhotoClockwise();
    });

    expect(requestMealThumbnail).toHaveBeenCalled();
    expect(result.current.editAiAssist.hasRun).toBe(false);
    expect(result.current.editAiAssist.predictions.personal_dual_dish.status).toBe('idle');
    expect(runMultiModelMealInputAssist).toHaveBeenCalledTimes(1);

    // Save after explicit selection -> re-run, adopt chip, and save
    await act(async () => {
      await result.current.editAiAssist.onRun?.();
    });
    act(() => {
      result.current.editAiAssist.onAdoptModel('personal_dual_dish');
    });
    act(() => {
      result.current.editAiAssist.onSelectMealNameChip(chip, 1);
    });
    await act(async () => {
      await result.current.saveEdit();
    });

    expect(MealService.updateMeal).toHaveBeenCalledWith(
      'meal-edit-1',
      expect.objectContaining({
        meal_name: '焼き魚定食',
        ai_source: 'mediapipe-static-image',
      })
    );
    expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        mealId: 'meal-edit-1',
        finalReview: expect.objectContaining({
          mealName: '焼き魚定食',
        }),
      })
    );
  });

  test('runs configured Gemini modelId on explicit edit trigger only, adopts Gemini candidate with manual protection, and upserts comparison log on save', async () => {
    (geminiAssistConfigStore.getConfig as jest.Mock).mockResolvedValue({
      enabled: true,
      apiKey: 'AIzaSyEditModalKey123',
      modelId: 'gemini-flash-latest',
    });
    (runGeminiComparisonCandidate as jest.Mock).mockResolvedValue({
      ...createEmptyGeminiPredictionEntry('success', 'gemini-flash-latest'),
      latencyMs: 380,
      suggestions: {
        source: 'gemini-flash-lite',
        mealNames: [
          {
            value: '特製ポークカレー',
            label: '特製ポークカレー',
            confidence: 0.96,
            source: 'gemini-flash-lite',
          },
        ],
        cuisineTypes: [
          { value: '洋食', label: '洋食', confidence: 0.96, source: 'gemini-flash-lite' },
        ],
        noteDraft: {
          value: 'スパイスが効いたポークカレー',
          label: 'スパイスが効いたポークカレー',
          confidence: 0.96,
          source: 'gemini-flash-lite',
        },
      },
    });

    const { result } = renderUseMealDetailEdit();

    act(() => {
      result.current.openEditModal();
    });

    await waitFor(() => {
      expect(geminiAssistConfigStore.getConfig).toHaveBeenCalledTimes(1);
      expect(result.current.editAiAssist.geminiEnabled).toBe(true);
      expect(result.current.editAiAssist.geminiModelId).toBe('gemini-flash-latest');
    });
    // Must not execute Gemini or local models merely upon opening modal
    expect(runGeminiComparisonCandidate).not.toHaveBeenCalled();
    expect(runMultiModelMealInputAssist).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.editAiAssist.onRun?.();
    });

    expect(runGeminiComparisonCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        photoUri: 'file:///docs/meal-edit-1.jpg',
        apiKey: 'AIzaSyEditModalKey123',
        modelId: 'gemini-flash-latest',
      })
    );

    act(() => {
      result.current.editAiAssist.onAdoptModel('gemini_flash_lite');
    });
    // Existing manual values are protected
    expect(result.current.editDraft.mealName).toBe('手入力カレー');
    expect(result.current.editDraft.notes).toBe('既存の手入力メモ');
    expect(result.current.editAiAssist.noteDraftSkippedManual).toBe(true);

    // Explicit chip selection replaces mealName, then Save persists and upserts comparison log
    const geminiChip =
      result.current.editAiAssist.predictions.gemini_flash_lite?.suggestions.mealNames[0];
    expect(geminiChip).toBeDefined();
    act(() => {
      result.current.editAiAssist.onSelectMealNameChip(geminiChip!, 1);
    });

    await act(async () => {
      await result.current.saveEdit();
    });

    expect(MealService.updateMeal).toHaveBeenCalledWith(
      'meal-edit-1',
      expect.objectContaining({
        meal_name: '特製ポークカレー',
        ai_source: 'gemini-flash-lite',
      })
    );
    expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        mealId: 'meal-edit-1',
        snapshot: expect.objectContaining({
          selection: {
            kind: 'adopted',
            modelId: 'gemini_flash_lite',
            selectedMealNameRank: 1,
          },
        }),
      })
    );
  });

  test('aborts in-flight Gemini request when closing edit modal without saving', async () => {
    let capturedSignal: AbortSignal | undefined;
    (geminiAssistConfigStore.getConfig as jest.Mock).mockResolvedValue({
      enabled: true,
      apiKey: 'AIzaSyEditCloseAbortKey',
    });
    (runGeminiComparisonCandidate as jest.Mock).mockImplementation(
      ({ signal }: { signal?: AbortSignal }) => {
        capturedSignal = signal;
        return new Promise(() => undefined);
      }
    );

    const { result } = renderUseMealDetailEdit();
    act(() => {
      result.current.openEditModal();
    });
    await waitFor(() => {
      expect(result.current.editAiAssist.geminiEnabled).toBe(true);
    });

    act(() => {
      void result.current.editAiAssist.onRun?.();
    });

    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(capturedSignal?.aborted).toBe(false);

    act(() => {
      result.current.closeEditModal();
    });

    expect(capturedSignal?.aborted).toBe(true);
  });
});
