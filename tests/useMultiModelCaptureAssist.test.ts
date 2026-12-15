import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { MultiModelMealAssistRunner, MultiModelRunResult } from '../src/ai/mealInputAssist';
import type {
  CaptureReviewEditableField,
  CaptureReviewState,
} from '../src/hooks/cameraCapture/useCameraCapture';
import { useMultiModelCaptureAssist } from '../src/hooks/cameraCapture/useMultiModelCaptureAssist';
import {
  createCaptureReview,
  createDeferred,
  createReadyRunResult,
} from './helpers/multiModelCaptureAssistTestHarness';

describe('useMultiModelCaptureAssist', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('automatically executes 3 models on both camera and library captures', async () => {
    const runner = jest
      .fn<ReturnType<MultiModelMealAssistRunner>, Parameters<MultiModelMealAssistRunner>>()
      .mockResolvedValue(createReadyRunResult());

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState | null }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: jest.fn(),
          runner,
        }),
      {
        initialProps: {
          review: createCaptureReview({ source: 'camera' }) as CaptureReviewState | null,
        },
      }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(result.current.isRunning).toBe(false);
      expect(result.current.predictions.personal_dual_dish.status).toBe('success');
    });
    expect(runner).toHaveBeenCalledTimes(1);

    // Switch to a library photo review
    rerender({
      review: createCaptureReview({
        source: 'library',
        photoUri: 'file:///tmp/library-photo.jpg',
        capturedAtMs: 1796870500000,
      }),
    });

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(runner).toHaveBeenCalledTimes(2);
    });
    expect(result.current.comparisonSnapshot?.captureSource).toBe('library');
  });

  test('stays disabled without running when AI input assist setting is off', async () => {
    const runner = jest.fn();
    const { result } = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview(),
        onCaptureReviewChange: jest.fn(),
        loadAiInputAssistEnabled: async () => false,
        runner,
      })
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(result.current.availability.kind).toBe('disabled');
    });
    expect(result.current.availability).toEqual({
      kind: 'disabled',
      reasonCode: 'setting_disabled',
      reason: '設定画面でAI入力補助をオンにすると利用できます。',
    });
    expect(runner).not.toHaveBeenCalled();
  });

  test('adopts personal_dual_dish with noteDraft auto-fill, switches models with clean rollback, and supports selectNone', async () => {
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    let latestReview = createCaptureReview();
    const onCaptureReviewChange = jest.fn(
      (field: CaptureReviewEditableField, value: string | boolean) => {
        latestReview = { ...latestReview, [field]: value };
      }
    );

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange,
          runner,
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(result.current.predictions.personal_dual_dish.status).toBe('success');
    });

    // 1. Adopt personal_dual_dish -> fills mealName, cuisineType, and notes
    act(() => {
      result.current.adoptModel('personal_dual_dish');
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('焼き魚定食');
    expect(latestReview.cuisineType).toBe('洋食');
    expect(latestReview.notes).toBe(
      'お味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。'
    );
    expect(result.current.selection).toEqual({
      kind: 'adopted',
      modelId: 'personal_dual_dish',
      selectedMealNameRank: 1,
    });
    expect(result.current.appliedMetadata).toEqual({
      aiSource: 'mediapipe-static-image',
      aiConfidence: 0.68,
      appliedFields: ['mealName', 'cuisineType', 'notes'],
    });

    // 2. Switch to cooking_method_9class -> updates mealName & cuisineType, rolls back untouched noteDraft
    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('魚料理');
    expect(latestReview.cuisineType).toBe('和食');
    expect(latestReview.notes).toBe('');
    expect(result.current.comparisonSnapshot?.draftTracking.noteDraftRolledBackOnSwitch).toBe(true);
    expect(result.current.comparisonSnapshot?.visitedModels).toEqual([
      'personal_dual_dish',
      'cooking_method_9class',
    ]);
    expect(result.current.comparisonSnapshot?.selectionChangesCount).toBe(2);

    // 3. Select Top-2 chip -> replaces mealName and updates rank
    act(() => {
      result.current.selectMealNameChip(
        { value: '煮物', label: '煮物', confidence: 0.2, source: 'mediapipe-static-image' },
        2
      );
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('煮物');
    expect(result.current.selection).toEqual({
      kind: 'adopted',
      modelId: 'cooking_method_9class',
      selectedMealNameRank: 2,
    });

    // 4. Select "どれも選ばない" -> rolls back untouched AI fields and clears appliedMetadata
    act(() => {
      result.current.selectNone();
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('');
    expect(latestReview.cuisineType).toBe('');
    expect(latestReview.notes).toBe('');
    expect(result.current.selection).toEqual({ kind: 'explicit_none' });
    expect(result.current.appliedMetadata).toBeNull();
  });

  test('protects user-entered mealName, cuisineType, and notes from overwrite and rollback', async () => {
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    let latestReview = createCaptureReview({
      mealName: '手入力の塩鮭',
      cuisineType: '中華',
      notes: '母の手作りメモ',
    });
    const onCaptureReviewChange = jest.fn(
      (field: CaptureReviewEditableField, value: string | boolean) => {
        latestReview = { ...latestReview, [field]: value };
      }
    );

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange,
          runner,
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.personal_dual_dish.status).toBe('success');
    });

    // Adopt personal_dual_dish while all 3 fields already have manual values
    act(() => {
      result.current.adoptModel('personal_dual_dish');
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('手入力の塩鮭');
    expect(latestReview.cuisineType).toBe('中華');
    expect(latestReview.notes).toBe('母の手作りメモ');
    expect(onCaptureReviewChange).not.toHaveBeenCalled();
    expect(result.current.noteDraftSkippedManual).toBe(true);
    expect(result.current.appliedMetadata).toBeNull();

    // User explicitly taps "末尾に追記"
    act(() => {
      result.current.appendSkippedNoteDraft();
    });
    rerender({ review: latestReview });
    expect(latestReview.notes).toBe(
      '母の手作りメモ\n\nお味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。'
    );
    expect(result.current.noteDraftManualAppended).toBe(true);

    // Selecting none must NOT erase the manually appended/edited notes
    act(() => {
      result.current.selectNone();
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('手入力の塩鮭');
    expect(latestReview.cuisineType).toBe('中華');
    expect(latestReview.notes).toBe(
      '母の手作りメモ\n\nお味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。'
    );
  });

  test('protects AI-filled notes once the user edits them before switching models', async () => {
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    let latestReview = createCaptureReview();
    const onCaptureReviewChange = jest.fn(
      (field: CaptureReviewEditableField, value: string | boolean) => {
        latestReview = { ...latestReview, [field]: value };
      }
    );

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange,
          runner,
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.personal_dual_dish.status).toBe('success');
    });

    act(() => {
      result.current.adoptModel('personal_dual_dish');
    });
    rerender({ review: latestReview });

    // User edits the auto-filled notes
    latestReview = {
      ...latestReview,
      notes: `${latestReview.notes} 美味しかった！`,
    };
    rerender({ review: latestReview });

    // Switch to universal_dining_23class -> edited notes must remain intact
    act(() => {
      result.current.adoptModel('universal_dining_23class');
    });
    rerender({ review: latestReview });

    expect(latestReview.notes).toBe(
      'お味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。 美味しかった！'
    );
    expect(result.current.comparisonSnapshot?.draftTracking.noteDraftRolledBackOnSwitch).toBe(
      false
    );
  });

  test('discards stale in-flight inference results when review closes or a new capture begins', async () => {
    const firstDeferred = createDeferred<MultiModelRunResult>();
    const secondDeferred = createDeferred<MultiModelRunResult>();
    const runner = jest
      .fn()
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise);

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState | null }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: jest.fn(),
          runner,
        }),
      {
        initialProps: {
          review: createCaptureReview({
            photoUri: 'file:///tmp/p1.jpg',
            capturedAtMs: 1,
          }) as CaptureReviewState | null,
        },
      }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.isRunning).toBe(true);
    });

    // User immediately captures a second photo before first run completes
    rerender({
      review: createCaptureReview({ photoUri: 'file:///tmp/p2.jpg', capturedAtMs: 2 }),
    });
    act(() => {
      jest.runOnlyPendingTimers();
    });

    // Resolve first stale run -> must be ignored
    const staleResult = createReadyRunResult();
    staleResult.predictions.cooking_method_9class.suggestions.mealNames = [
      { value: '古い料理', label: '古い料理', confidence: 0.9, source: 'mediapipe-static-image' },
    ];
    await act(async () => {
      firstDeferred.resolve(staleResult);
      await Promise.resolve();
    });

    expect(result.current.predictions.cooking_method_9class.status).toBe('running');

    // Resolve second active run -> applied
    await act(async () => {
      secondDeferred.resolve(createReadyRunResult());
      await Promise.resolve();
    });

    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.cooking_method_9class.suggestions.mealNames[0].value).toBe(
      '魚料理'
    );
  });

  test('ignores adoptModel when the target model has zero suggestions', async () => {
    const emptyResult = createReadyRunResult();
    emptyResult.predictions.cooking_method_9class.suggestions = {
      source: 'mediapipe-static-image',
      noteDraft: null,
      mealNames: [],
      cuisineTypes: [],
    };
    const runner = jest.fn().mockResolvedValue(emptyResult);

    const { result } = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview(),
        onCaptureReviewChange: jest.fn(),
        runner,
      })
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.cooking_method_9class.status).toBe('success');
    });

    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });

    expect(result.current.selection).toEqual({ kind: 'unselected' });
  });

  test('autoRun=false performs lightweight availability check without running inference until run() is invoked', async () => {
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    const loadAiInputAssistEnabled = jest.fn().mockResolvedValue(true);
    const checkBridgeAvailability = jest.fn(() => ({ kind: 'ready' as const }));

    const { result } = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview({
          mealName: '既存カレー',
          cuisineType: '洋食',
          notes: '既存メモ',
        }),
        onCaptureReviewChange: jest.fn(),
        autoRun: false,
        loadAiInputAssistEnabled,
        checkBridgeAvailability,
        runner,
      })
    );

    await waitFor(() => {
      expect(loadAiInputAssistEnabled).toHaveBeenCalledTimes(1);
    });
    act(() => {
      jest.runOnlyPendingTimers();
    });

    expect(runner).not.toHaveBeenCalled();
    expect(result.current.hasRun).toBe(false);
    expect(result.current.isRunning).toBe(false);
    expect(result.current.availability).toEqual({ kind: 'enabled' });

    await act(async () => {
      await result.current.run();
    });

    expect(runner).toHaveBeenCalledTimes(1);
    expect(result.current.hasRun).toBe(true);
    expect(result.current.predictions.cooking_method_9class.status).toBe('success');
  });

  test('protects existing values on adoptModel and restores pre-chip existing values on selectNone unless manually edited', async () => {
    const testResult = createReadyRunResult();
    testResult.predictions.universal_dining_23class.suggestions = {
      source: 'mediapipe-static-image',
      noteDraft: null,
      mealNames: [],
      cuisineTypes: [
        { value: '和食', label: '和食', confidence: 0.64, source: 'mediapipe-static-image' },
      ],
    };
    const runner = jest.fn().mockResolvedValue(testResult);
    let latestReview = createCaptureReview({
      mealName: '既存カレー',
      cuisineType: 'その他',
      notes: '既存の手入力メモ',
    });

    const handleChange = (field: CaptureReviewEditableField, value: string | boolean) => {
      latestReview = {
        ...latestReview,
        [field]: value,
      };
    };

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: handleChange,
          autoRun: false,
          runner,
        }),
      { initialProps: { review: latestReview } }
    );

    await act(async () => {
      await result.current.run();
    });

    // 1. adoptModel skips existing mealName, cuisineType, and notes
    act(() => {
      result.current.adoptModel('personal_dual_dish');
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('既存カレー');
    expect(latestReview.cuisineType).toBe('その他');
    expect(latestReview.notes).toBe('既存の手入力メモ');
    expect(result.current.noteDraftSkippedManual).toBe(true);

    // 2. Append skipped noteDraft safely -> preserves existing note + suffix
    act(() => {
      result.current.appendSkippedNoteDraft();
    });
    rerender({ review: latestReview });
    const appendedNotes =
      '既存の手入力メモ\n\nお味噌汁がついた焼き魚。一汁三菜・夕定食スタイルのごはんです。';
    expect(latestReview.notes).toBe(appendedNotes);

    // 3. Explicit chip taps overwrite mealName & cuisineType while storing pre-chip existing values
    const secondMealChip = result.current.predictions.personal_dual_dish.suggestions.mealNames[1]!;
    const cuisineChip = result.current.predictions.personal_dual_dish.suggestions.cuisineTypes[0]!;
    act(() => {
      result.current.selectMealNameChip(secondMealChip, 2);
    });
    rerender({ review: latestReview });
    act(() => {
      result.current.selectCuisineChip(cuisineChip);
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('お味噌汁');
    expect(latestReview.cuisineType).toBe('洋食');

    // 4. Switching to a model with no mealNames restores pre-chip existing mealName, and selectNone restores cuisineType too; appended notes stay intact
    act(() => {
      result.current.adoptModel('universal_dining_23class');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('既存カレー');
    expect(latestReview.cuisineType).toBe('和食');

    act(() => {
      result.current.selectNone();
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('既存カレー');
    expect(latestReview.cuisineType).toBe('その他');
    expect(latestReview.notes).toBe(appendedNotes);

    // 5. If user manually edits after chip selection, selectNone does NOT roll back user edits
    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    const firstChip = result.current.predictions.cooking_method_9class.suggestions.mealNames[0]!;
    act(() => {
      result.current.selectMealNameChip(firstChip, 1);
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('魚料理');

    latestReview = { ...latestReview, mealName: '手作りの魚料理' };
    rerender({ review: latestReview });

    act(() => {
      result.current.selectNone();
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('手作りの魚料理');
  });

  test('cancels in-flight inference and resets to idle without auto-rerun when photoUri changes under autoRun=false', async () => {
    const deferred = createDeferred<MultiModelRunResult>();
    const runner = jest.fn().mockReturnValueOnce(deferred.promise);

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState | null }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: jest.fn(),
          autoRun: false,
          runner,
        }),
      {
        initialProps: {
          review: createCaptureReview({
            photoUri: 'file:///docs/meal-orig.jpg',
            capturedAtMs: 1234,
          }) as CaptureReviewState | null,
        },
      }
    );

    act(() => {
      void result.current.run();
    });

    await waitFor(() => {
      expect(result.current.isRunning).toBe(true);
      expect(result.current.hasRun).toBe(true);
    });

    // Photo rotated inside edit modal -> photoUri changes
    rerender({
      review: createCaptureReview({
        photoUri: 'file:///docs/meal-rotated.jpg',
        capturedAtMs: 1234,
      }),
    });

    expect(result.current.hasRun).toBe(false);
    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.cooking_method_9class.status).toBe('idle');

    // Old deferred resolves after rotation -> discarded
    await act(async () => {
      deferred.resolve(createReadyRunResult());
      await Promise.resolve();
    });

    expect(result.current.hasRun).toBe(false);
    expect(result.current.predictions.cooking_method_9class.status).toBe('idle');
    expect(runner).toHaveBeenCalledTimes(1);
  });

  test('applies, rolls back, protects, and appends noteDraft uniformly for cooking_method_9class and universal_dining_23class', async () => {
    const ready = createReadyRunResult();
    const customRunResult: MultiModelRunResult = {
      ...ready,
      predictions: {
        ...ready.predictions,
        cooking_method_9class: {
          ...ready.predictions.cooking_method_9class,
          suggestions: {
            ...ready.predictions.cooking_method_9class.suggestions,
            noteDraft: {
              value: '魚料理を中心とした和食の一品です。',
              label: '魚料理を中心とした和食の一品です。',
              confidence: 0.72,
              source: 'mediapipe-static-image',
            },
          },
        },
        universal_dining_23class: {
          ...ready.predictions.universal_dining_23class,
          suggestions: {
            ...ready.predictions.universal_dining_23class.suggestions,
            noteDraft: {
              value: '焼き魚定食を中心とした和食の一品です。',
              label: '焼き魚定食を中心とした和食の一品です。',
              confidence: 0.64,
              source: 'mediapipe-static-image',
            },
          },
        },
        personal_dual_dish: {
          ...ready.predictions.personal_dual_dish,
          suggestions: {
            ...ready.predictions.personal_dual_dish.suggestions,
            noteDraft: null,
          },
        },
      },
    };
    const runner = jest.fn().mockResolvedValue(customRunResult);

    let latestReview = createCaptureReview();
    const onCaptureReviewChange = jest.fn(
      (field: CaptureReviewEditableField, value: string | boolean) => {
        latestReview = { ...latestReview, [field]: value };
      }
    );

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange,
          runner,
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.cooking_method_9class.status).toBe('success');
    });

    // 1. Adopt cooking_method_9class -> fills mealName, cuisineType, and noteDraft
    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('魚料理');
    expect(latestReview.notes).toBe('魚料理を中心とした和食の一品です。');
    expect(result.current.appliedMetadata?.appliedFields).toEqual([
      'mealName',
      'cuisineType',
      'notes',
    ]);

    // 2. Switch to universal_dining_23class -> updates notes to universal_dining_23class noteDraft
    act(() => {
      result.current.adoptModel('universal_dining_23class');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('焼き魚定食');
    expect(latestReview.notes).toBe('焼き魚定食を中心とした和食の一品です。');

    // 3. Switch to personal_dual_dish (no noteDraft in this fixture) -> rolls back untouched noteDraft
    act(() => {
      result.current.adoptModel('personal_dual_dish');
    });
    rerender({ review: latestReview });
    expect(latestReview.notes).toBe('');
    expect(result.current.comparisonSnapshot?.draftTracking.noteDraftRolledBackOnSwitch).toBe(true);

    // 4. Manual notes present -> protect notes and allow appendSkippedNoteDraft for cooking_method_9class
    latestReview = { ...latestReview, notes: '手書きメモあり' };
    rerender({ review: latestReview });
    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    expect(latestReview.notes).toBe('手書きメモあり');
    expect(result.current.noteDraftSkippedManual).toBe(true);

    act(() => {
      result.current.appendSkippedNoteDraft();
    });
    rerender({ review: latestReview });
    expect(latestReview.notes).toBe('手書きメモあり\n\n魚料理を中心とした和食の一品です。');
    expect(result.current.noteDraftManualAppended).toBe(true);
  });
});
