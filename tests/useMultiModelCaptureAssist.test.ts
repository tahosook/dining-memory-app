import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  createEmptyGeminiPredictionEntry,
  createEmptyMultiModelPredictions,
  type GeminiComparisonRunner,
  type MultiModelMealAssistRunner,
  type MultiModelPredictionEntry,
  type MultiModelRunResult,
} from '../src/ai/mealInputAssist';
import type {
  CaptureReviewEditableField,
  CaptureReviewState,
} from '../src/hooks/cameraCapture/useCameraCapture';
import { useMultiModelCaptureAssist } from '../src/hooks/cameraCapture/useMultiModelCaptureAssist';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createCaptureReview(overrides: Partial<CaptureReviewState> = {}): CaptureReviewState {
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

function createReadyRunResult(): MultiModelRunResult {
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

  test('runs Gemini concurrently when opted in, exposes local 3 models before Gemini finishes, and handles Gemini adopt/noteDraft/rollback', async () => {
    const localDeferred = createDeferred<MultiModelRunResult>();
    const geminiDeferred = createDeferred<MultiModelPredictionEntry>();
    const runner = jest.fn().mockReturnValueOnce(localDeferred.promise);
    const geminiRunner = jest.fn<
      ReturnType<GeminiComparisonRunner>,
      Parameters<GeminiComparisonRunner>
    >(() => geminiDeferred.promise);

    let latestReview = createCaptureReview();
    const onCaptureReviewChange = jest.fn(
      (field: CaptureReviewEditableField, value: string | boolean) => {
        latestReview = { ...latestReview, [field]: value };
      }
    );

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState | null }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange,
          loadGeminiConfig: async () => ({ enabled: true, apiKey: 'AIzaSyTestParallel123' }),
          runner,
          geminiRunner,
        }),
      { initialProps: { review: latestReview as CaptureReviewState | null } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(runner).toHaveBeenCalledTimes(1);
      expect(geminiRunner).toHaveBeenCalledTimes(1);
    });
    expect(result.current.geminiEnabled).toBe(true);
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('running');

    // Local 3 models complete BEFORE Gemini resolves -> immediately adoptable
    await act(async () => {
      localDeferred.resolve(createReadyRunResult());
      await Promise.resolve();
    });

    expect(result.current.predictions.cooking_method_9class.status).toBe('success');
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('running');

    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('魚料理');
    expect(latestReview.cuisineType).toBe('和食');

    // Gemini finishes later -> updates 4th candidate entry cleanly without breaking selection
    const geminiSuccess: MultiModelPredictionEntry = {
      ...createEmptyGeminiPredictionEntry('success'),
      latencyMs: 420,
      suggestions: {
        source: 'gemini-flash-lite',
        mealNames: [
          {
            value: 'サバの味噌煮定食',
            label: 'サバの味噌煮定食',
            confidence: 0.94,
            source: 'gemini-flash-lite',
          },
        ],
        cuisineTypes: [
          { value: '和食', label: '和食', confidence: 0.94, source: 'gemini-flash-lite' },
        ],
        noteDraft: {
          value: 'サバの味噌煮とほうれん草のおひたし',
          label: 'サバの味噌煮とほうれん草のおひたし',
          confidence: 0.94,
          source: 'gemini-flash-lite',
        },
      },
    };

    await act(async () => {
      geminiDeferred.resolve(geminiSuccess);
      await Promise.resolve();
    });

    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('success');

    // Switch to Gemini -> updates mealName & autofills noteDraft
    act(() => {
      result.current.adoptModel('gemini_flash_lite');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('サバの味噌煮定食');
    expect(latestReview.notes).toBe('サバの味噌煮とほうれん草のおひたし');
    expect(result.current.selection).toEqual({
      kind: 'adopted',
      modelId: 'gemini_flash_lite',
      selectedMealNameRank: 1,
    });

    // Switch back to cooking_method_9class -> rolls back untouched Gemini noteDraft
    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('魚料理');
    expect(latestReview.notes).toBe('');
    expect(result.current.comparisonSnapshot?.draftTracking.noteDraftRolledBackOnSwitch).toBe(true);
  });

  test('never calls geminiRunner when Gemini is disabled or API key is empty, and keeps local 3 models usable when Gemini fails offline', async () => {
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    const geminiRunner = jest.fn();

    const disabledHook = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview(),
        onCaptureReviewChange: jest.fn(),
        loadGeminiConfig: async () => ({ enabled: false, apiKey: 'AIzaSyUnused' }),
        runner,
        geminiRunner,
      })
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(runner).toHaveBeenCalledTimes(1);
      expect(disabledHook.result.current.hasRun).toBe(true);
      expect(disabledHook.result.current.isRunning).toBe(false);
    });
    expect(geminiRunner).not.toHaveBeenCalled();
    expect(disabledHook.result.current.predictions.gemini_flash_lite).toBeUndefined();

    // Now test offline error from Gemini while local succeeds
    const offlineGeminiRunner = jest.fn().mockResolvedValue({
      ...createEmptyGeminiPredictionEntry('error'),
      errorCode: 'E_GEMINI_OFFLINE',
      errorMessage: 'オフラインです',
    });

    let latestReview = createCaptureReview();
    const onChange = jest.fn((field: CaptureReviewEditableField, value: string | boolean) => {
      latestReview = { ...latestReview, [field]: value };
    });

    const offlineHook = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: onChange,
          loadGeminiConfig: async () => ({ enabled: true, apiKey: 'AIzaSyOfflineKey' }),
          runner,
          geminiRunner: offlineGeminiRunner,
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(runner).toHaveBeenCalledTimes(2);
      expect(offlineGeminiRunner).toHaveBeenCalledTimes(1);
      expect(offlineHook.result.current.hasRun).toBe(true);
      expect(offlineHook.result.current.isRunning).toBe(false);
    });
    expect(offlineHook.result.current.predictions.gemini_flash_lite?.status).toBe('error');
    expect(offlineHook.result.current.predictions.gemini_flash_lite?.errorCode).toBe(
      'E_GEMINI_OFFLINE'
    );

    act(() => {
      offlineHook.result.current.adoptModel('cooking_method_9class');
    });
    expect(latestReview.mealName).toBe('魚料理');
  });

  test('aborts in-flight Gemini AbortSignal on retake/close and ignores late responses', async () => {
    let capturedSignal: AbortSignal | undefined;
    const localDeferred = createDeferred<MultiModelRunResult>();
    const geminiDeferred = createDeferred<MultiModelPredictionEntry>();

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState | null }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: jest.fn(),
          loadGeminiConfig: async () => ({ enabled: true, apiKey: 'AIzaSyAbortTestKey' }),
          runner: jest.fn().mockReturnValue(localDeferred.promise),
          geminiRunner: jest.fn(({ signal }) => {
            capturedSignal = signal;
            return geminiDeferred.promise;
          }),
        }),
      {
        initialProps: {
          review: createCaptureReview({
            photoUri: 'file:///tmp/first.jpg',
            capturedAtMs: 100,
          }) as CaptureReviewState | null,
        },
      }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(capturedSignal?.aborted).toBe(false);

    // Cancel / close review while Gemini is still in flight
    rerender({ review: null });
    expect(capturedSignal?.aborted).toBe(true);

    // Late Gemini arrival must be ignored
    await act(async () => {
      geminiDeferred.resolve(createEmptyGeminiPredictionEntry('success'));
      await Promise.resolve();
    });
    expect(result.current.predictions.gemini_flash_lite).toBeUndefined();
  });

  test('protects existing manual notes on Gemini adoption and supports appendSkippedNoteDraft', async () => {
    const geminiSuccess: MultiModelPredictionEntry = {
      ...createEmptyGeminiPredictionEntry('success'),
      suggestions: {
        source: 'gemini-flash-lite',
        mealNames: [
          {
            value: '唐揚げ定食',
            label: '唐揚げ定食',
            confidence: 0.9,
            source: 'gemini-flash-lite',
          },
        ],
        cuisineTypes: [
          { value: '和食', label: '和食', confidence: 0.9, source: 'gemini-flash-lite' },
        ],
        noteDraft: {
          value: 'ジューシーな唐揚げと千切りキャベツ',
          label: 'ジューシーな唐揚げと千切りキャベツ',
          confidence: 0.9,
          source: 'gemini-flash-lite',
        },
      },
    };

    let latestReview = createCaptureReview({
      mealName: '手入力の唐揚げ',
      cuisineType: '洋食',
      notes: '既存の手書きメモ',
    });
    const onChange = jest.fn((field: CaptureReviewEditableField, value: string | boolean) => {
      latestReview = { ...latestReview, [field]: value };
    });

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange: onChange,
          loadGeminiConfig: async () => ({ enabled: true, apiKey: 'AIzaSyManualNoteTest' }),
          runner: jest.fn().mockResolvedValue(createReadyRunResult()),
          geminiRunner: jest.fn().mockResolvedValue(geminiSuccess),
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.gemini_flash_lite?.status).toBe('success');
    });

    act(() => {
      result.current.adoptModel('gemini_flash_lite');
    });
    rerender({ review: latestReview });

    expect(latestReview.mealName).toBe('手入力の唐揚げ');
    expect(latestReview.cuisineType).toBe('洋食');
    expect(latestReview.notes).toBe('既存の手書きメモ');
    expect(result.current.noteDraftSkippedManual).toBe(true);

    act(() => {
      result.current.appendSkippedNoteDraft();
    });
    rerender({ review: latestReview });
    expect(latestReview.notes).toBe('既存の手書きメモ\n\nジューシーな唐揚げと千切りキャベツ');
    expect(result.current.noteDraftManualAppended).toBe(true);
  });

  test('starts and finishes local 3 models immediately without awaiting slow loadGeminiConfig, then starts Gemini afterward', async () => {
    const configDeferred = createDeferred<{ enabled: boolean; apiKey: string | null }>();
    const localDeferred = createDeferred<MultiModelRunResult>();
    const geminiDeferred = createDeferred<MultiModelPredictionEntry>();

    const runner = jest.fn().mockReturnValue(localDeferred.promise);
    const geminiRunner = jest.fn().mockReturnValue(geminiDeferred.promise);
    let latestReview = createCaptureReview();
    const onCaptureReviewChange = jest.fn(
      (field: CaptureReviewEditableField, value: string | boolean) => {
        latestReview = { ...latestReview, [field]: value };
      }
    );

    const { result, rerender } = renderHook(
      ({ review }: { review: CaptureReviewState | null }) =>
        useMultiModelCaptureAssist({
          captureReview: review,
          onCaptureReviewChange,
          loadGeminiConfig: () => configDeferred.promise,
          runner,
          geminiRunner,
        }),
      { initialProps: { review: latestReview as CaptureReviewState | null } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    // Local 3 models start immediately even though loadGeminiConfig has not resolved yet
    await waitFor(() => {
      expect(runner).toHaveBeenCalledTimes(1);
    });
    expect(geminiRunner).not.toHaveBeenCalled();

    // Local 3 models resolve and become adoptable while loadGeminiConfig is still pending -> isRunning clears immediately
    await act(async () => {
      localDeferred.resolve(createReadyRunResult());
      await Promise.resolve();
    });
    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.cooking_method_9class.status).toBe('success');
    expect(result.current.predictions.gemini_flash_lite).toBeUndefined();

    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    expect(latestReview.mealName).toBe('魚料理');
    expect(latestReview.cuisineType).toBe('和食');

    // Now loadGeminiConfig resolves -> Gemini starts without clobbering completed local results
    await act(async () => {
      configDeferred.resolve({ enabled: true, apiKey: 'AIzaSySlowConfigTest' });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(geminiRunner).toHaveBeenCalledTimes(1);
    });
    expect(result.current.isRunning).toBe(true);
    expect(result.current.predictions.cooking_method_9class.status).toBe('success');
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('running');

    // Aborting before Gemini finishes keeps local adoption intact and suppresses late Gemini result
    act(() => {
      result.current.abortGemini();
    });
    await act(async () => {
      geminiDeferred.resolve(createEmptyGeminiPredictionEntry('success'));
      await Promise.resolve();
    });
    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('running');
    expect(latestReview.mealName).toBe('魚料理');
  });

  test('does not invoke geminiRunner if aborted while loadGeminiConfig is still pending', async () => {
    const configDeferred = createDeferred<{ enabled: boolean; apiKey: string | null }>();
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    const geminiRunner = jest.fn();

    const { result } = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview(),
        onCaptureReviewChange: jest.fn(),
        loadGeminiConfig: () => configDeferred.promise,
        runner,
        geminiRunner,
      })
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.cooking_method_9class.status).toBe('success');
      expect(result.current.isRunning).toBe(false);
    });

    act(() => {
      result.current.abortGemini();
    });
    await act(async () => {
      configDeferred.resolve({ enabled: true, apiKey: 'AIzaSyAbortedDuringConfig' });
      await Promise.resolve();
    });

    expect(geminiRunner).not.toHaveBeenCalled();
    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.gemini_flash_lite).toBeUndefined();
  });

  test('clears isRunning on local completion even when loadGeminiConfig fails or returns disabled', async () => {
    const configDeferred = createDeferred<{ enabled: boolean; apiKey: string | null }>();
    const runner = jest.fn().mockResolvedValue(createReadyRunResult());
    const geminiRunner = jest.fn();

    const { result } = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview(),
        onCaptureReviewChange: jest.fn(),
        loadGeminiConfig: () => configDeferred.promise,
        runner,
        geminiRunner,
      })
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });
    await waitFor(() => {
      expect(result.current.predictions.cooking_method_9class.status).toBe('success');
      expect(result.current.isRunning).toBe(false);
    });

    await act(async () => {
      configDeferred.reject(new Error('config store read failed'));
      await Promise.resolve();
    });

    expect(geminiRunner).not.toHaveBeenCalled();
    expect(result.current.isRunning).toBe(false);
    expect(result.current.geminiEnabled).toBe(false);
  });

  test('passes configured Gemini modelId from store to geminiRunner and comparisonSnapshot modelVersion', async () => {
    const geminiRunner = jest.fn(async ({ modelId }: { modelId?: string }) => ({
      ...createEmptyGeminiPredictionEntry('success', modelId),
      latencyMs: 320,
      suggestions: {
        source: 'gemini-flash-lite' as const,
        mealNames: [
          {
            value: '麻婆豆腐定食',
            label: '麻婆豆腐定食',
            confidence: 0.91,
            source: 'gemini-flash-lite' as const,
          },
        ],
        cuisineTypes: [
          {
            value: '中華' as const,
            label: '中華',
            confidence: 0.91,
            source: 'gemini-flash-lite' as const,
          },
        ],
        noteDraft: null,
      },
    }));

    const { result } = renderHook(() =>
      useMultiModelCaptureAssist({
        captureReview: createCaptureReview(),
        onCaptureReviewChange: jest.fn(),
        loadGeminiConfig: async () => ({
          enabled: true,
          apiKey: 'AIzaSyCustomModelKey',
          modelId: 'gemini-4-hydrogen',
        }),
        runner: jest.fn().mockResolvedValue(createReadyRunResult()),
        geminiRunner,
      })
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(geminiRunner).toHaveBeenCalledWith(
        expect.objectContaining({
          modelId: 'gemini-4-hydrogen',
        })
      );
      expect(result.current.predictions.gemini_flash_lite?.status).toBe('success');
    });
    expect(result.current.geminiModelId).toBe('gemini-4-hydrogen');
    expect(result.current.comparisonSnapshot?.predictions.gemini_flash_lite?.modelVersion).toBe(
      'gemini-4-hydrogen'
    );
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

  test('retryGemini retries only Gemini after timeout/error without re-running local 3 models or clearing selection', async () => {
    const localRunner = jest.fn().mockResolvedValue(createReadyRunResult());
    const retryDeferred = createDeferred<MultiModelPredictionEntry>();
    const geminiRunner = jest
      .fn()
      .mockResolvedValueOnce({
        ...createEmptyGeminiPredictionEntry('error', 'gemini-4-hydrogen'),
        latencyMs: 60000,
        errorCode: 'E_GEMINI_TIMEOUT',
        errorMessage: '応答がタイムアウトしました。',
      })
      .mockImplementationOnce(() => retryDeferred.promise);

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
          loadGeminiConfig: async () => ({
            enabled: true,
            apiKey: 'AIzaSyRetryTestKey',
            modelId: 'gemini-4-hydrogen',
          }),
          runner: localRunner,
          geminiRunner,
        }),
      { initialProps: { review: latestReview } }
    );

    act(() => {
      jest.runOnlyPendingTimers();
    });

    await waitFor(() => {
      expect(result.current.predictions.cooking_method_9class.status).toBe('success');
      expect(result.current.predictions.gemini_flash_lite?.status).toBe('error');
      expect(result.current.isRunning).toBe(false);
    });
    expect(localRunner).toHaveBeenCalledTimes(1);
    expect(geminiRunner).toHaveBeenCalledTimes(1);

    // User adopts a local model first while Gemini failed
    act(() => {
      result.current.adoptModel('cooking_method_9class');
    });
    rerender({ review: latestReview });
    expect(result.current.selection).toEqual({
      kind: 'adopted',
      modelId: 'cooking_method_9class',
      selectedMealNameRank: 1,
    });
    expect(latestReview.mealName).toBe('魚料理');

    // Retry Gemini only
    let retryPromise!: Promise<void>;
    act(() => {
      retryPromise = result.current.retryGemini();
    });

    await waitFor(() => {
      expect(geminiRunner).toHaveBeenCalledTimes(2);
    });
    // Local 3 models were NOT re-run and existing adoption stays intact
    expect(localRunner).toHaveBeenCalledTimes(1);
    expect(result.current.isRunning).toBe(true);
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('running');
    expect(result.current.predictions.cooking_method_9class.status).toBe('success');
    expect(result.current.selection).toEqual({
      kind: 'adopted',
      modelId: 'cooking_method_9class',
      selectedMealNameRank: 1,
    });

    // Double-calling retryGemini while in flight is ignored (no auto/duplicate retry)
    await act(async () => {
      await result.current.retryGemini();
    });
    expect(geminiRunner).toHaveBeenCalledTimes(2);

    // Resolve retry with success
    await act(async () => {
      retryDeferred.resolve({
        ...createEmptyGeminiPredictionEntry('success', 'gemini-4-hydrogen'),
        latencyMs: 4200,
        suggestions: {
          source: 'gemini-flash-lite',
          mealNames: [
            {
              value: '焼きサバ定食',
              label: '焼きサバ定食',
              confidence: 0.93,
              source: 'gemini-flash-lite',
            },
          ],
          cuisineTypes: [
            { value: '和食', label: '和食', confidence: 0.93, source: 'gemini-flash-lite' },
          ],
          noteDraft: {
            value: '焼きサバと小鉢の和定食です。',
            label: '焼きサバと小鉢の和定食です。',
            confidence: 0.93,
            source: 'gemini-flash-lite',
          },
        },
      });
      await retryPromise;
    });

    expect(result.current.isRunning).toBe(false);
    expect(result.current.predictions.gemini_flash_lite?.status).toBe('success');
    expect(result.current.predictions.gemini_flash_lite?.suggestions.mealNames[0]?.value).toBe(
      '焼きサバ定食'
    );
    expect(localRunner).toHaveBeenCalledTimes(1);
    expect(geminiRunner).toHaveBeenCalledTimes(2);
  });
});
