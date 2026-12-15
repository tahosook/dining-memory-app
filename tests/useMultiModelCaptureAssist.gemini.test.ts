import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  createEmptyGeminiPredictionEntry,
  type GeminiComparisonRunner,
  type MultiModelPredictionEntry,
  type MultiModelRunResult,
} from '../src/ai/mealInputAssist';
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

describe('useMultiModelCaptureAssist (Gemini comparison)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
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
