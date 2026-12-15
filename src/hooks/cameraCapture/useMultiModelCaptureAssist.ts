import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GEMINI_MODEL_ID,
  normalizeGeminiModelId,
} from '../../ai/mealInputAssist/geminiConfig';
import {
  createEmptyGeminiPredictionEntry,
  createEmptyMultiModelPredictions,
  getMultiModelBridgeAvailability,
  prewarmMultiModelMealInputAssist,
  runGeminiComparisonCandidate,
  runMultiModelMealInputAssist,
  type GeminiComparisonRunner,
  type MultiModelMealAssistRunner,
  type MultiModelPredictionsMap,
} from '../../ai/mealInputAssist/multiModelMealAssistRunner';
import { buildMealInputAssistRequest } from '../../ai/mealInputAssist/request';
import type {
  AppliedMealInputAssistMetadata,
  MealInputAssistCuisineSuggestion,
  MealInputAssistPrewarmStatus,
  MealInputAssistTextSuggestion,
} from '../../ai/mealInputAssist/types';
import {
  LOCAL_COMPARISON_MODEL_IDS,
  type ComparisonModelId,
} from '../../domain/ai/comparisonModelIds';
import {
  type CaptureReviewEditableField,
  type CaptureReviewState,
  type MultiModelAssistAvailability,
  type MultiModelComparisonSnapshot,
  type MultiModelDraftTracking,
  type MultiModelSelectionState,
} from '../../domain/ai/multiModelAssistTypes';
import {
  createEmptyAiAppliedSnapshot,
  INITIAL_DRAFT_TRACKING,
  transitionAdoptModel,
  transitionAppendSkippedNoteDraft,
  transitionSelectCuisineChip,
  transitionSelectMealNameChip,
  transitionSelectNone,
  type AiAppliedDraftSnapshot,
  type MultiModelDraftSessionState,
  type MultiModelDraftTransitionResult,
} from '../../domain/ai/multiModelDraftState';
import { AppSettingsService } from '../../database/services/AppSettingsService';
import {
  geminiAssistConfigStore,
  type GeminiAssistConfig,
} from '../../database/services/geminiAssistConfigStore';
import { sanitizeLogObject } from '../../utils/logSanitizer';

export type {
  MultiModelAssistAvailability,
  MultiModelComparisonSnapshot,
  MultiModelDraftTracking,
  MultiModelSelectionState,
};

interface UseMultiModelCaptureAssistParams {
  captureReview: CaptureReviewState | null;
  onCaptureReviewChange: (field: CaptureReviewEditableField, value: string | boolean) => void;
  autoRun?: boolean;
  loadAiInputAssistEnabled?: () => Promise<boolean>;
  loadGeminiConfig?: () => Promise<
    Pick<GeminiAssistConfig, 'enabled' | 'apiKey'> & { modelId?: string | null }
  >;
  runner?: MultiModelMealAssistRunner;
  geminiRunner?: GeminiComparisonRunner;
  prewarmRunner?: () => Promise<void>;
  checkBridgeAvailability?: () => { kind: 'ready' } | { kind: 'unavailable'; reason: string };
}

export function useMultiModelCaptureAssist({
  captureReview,
  onCaptureReviewChange,
  autoRun = true,
  loadAiInputAssistEnabled,
  loadGeminiConfig,
  runner,
  geminiRunner,
  prewarmRunner,
  checkBridgeAvailability,
}: UseMultiModelCaptureAssistParams) {
  const [availability, setAvailability] = useState<MultiModelAssistAvailability>({
    kind: 'enabled',
  });
  const [geminiEnabled, setGeminiEnabled] = useState(false);
  const [geminiModelId, setGeminiModelId] = useState<string>(DEFAULT_GEMINI_MODEL_ID);
  const [hasRun, setHasRun] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [predictions, setPredictions] = useState<MultiModelPredictionsMap>(() =>
    createEmptyMultiModelPredictions('idle')
  );
  const [selection, setSelection] = useState<MultiModelSelectionState>({ kind: 'unselected' });
  const [prewarmStatus, setPrewarmStatus] = useState<MealInputAssistPrewarmStatus>('idle');
  const [appliedMetadata, setAppliedMetadata] = useState<AppliedMealInputAssistMetadata | null>(
    null
  );
  const [selectionChangesCount, setSelectionChangesCount] = useState(0);
  const [visitedModels, setVisitedModels] = useState<ComparisonModelId[]>([]);
  const [draftTracking, setDraftTracking] =
    useState<MultiModelDraftTracking>(INITIAL_DRAFT_TRACKING);

  const requestIdRef = useRef(0);
  const geminiRequestIdRef = useRef(0);
  const isRunningRef = useRef(false);
  const localRunningRef = useRef(false);
  const geminiRunningRef = useRef(false);
  const geminiAttemptPendingRef = useRef(false);
  const isPrewarmingRef = useRef(false);
  const geminiAbortControllerRef = useRef<AbortController | null>(null);
  const availabilityRef = useRef<MultiModelAssistAvailability>(availability);
  availabilityRef.current = availability;
  const geminiModelIdRef = useRef<string>(geminiModelId);
  geminiModelIdRef.current = geminiModelId;
  const captureReviewRef = useRef<CaptureReviewState | null>(captureReview);
  captureReviewRef.current = captureReview;

  const predictionsRef = useRef<MultiModelPredictionsMap>(predictions);
  predictionsRef.current = predictions;

  const selectionRef = useRef<MultiModelSelectionState>(selection);
  selectionRef.current = selection;

  const aiAppliedRef = useRef<AiAppliedDraftSnapshot>(createEmptyAiAppliedSnapshot());
  const restoreBeforeAiRef = useRef<AiAppliedDraftSnapshot>(createEmptyAiAppliedSnapshot());
  const draftTrackingRef = useRef<MultiModelDraftTracking>(INITIAL_DRAFT_TRACKING);
  const appliedMetadataRef = useRef<AppliedMealInputAssistMetadata | null>(appliedMetadata);
  appliedMetadataRef.current = appliedMetadata;
  const selectionChangesCountRef = useRef<number>(selectionChangesCount);
  selectionChangesCountRef.current = selectionChangesCount;
  const visitedModelsRef = useRef<ComparisonModelId[]>(visitedModels);
  visitedModelsRef.current = visitedModels;

  const reviewKey = captureReview
    ? `${captureReview.photoUri}::${captureReview.capturedAtMs}`
    : null;

  const loadEnabledSetting = useMemo(
    () =>
      loadAiInputAssistEnabled ??
      (runner ? async () => true : () => AppSettingsService.getAiInputAssistEnabled()),
    [loadAiInputAssistEnabled, runner]
  );

  const resolveBridgeAvailability = useMemo(
    () =>
      checkBridgeAvailability ??
      (runner ? () => ({ kind: 'ready' as const }) : () => getMultiModelBridgeAvailability()),
    [checkBridgeAvailability, runner]
  );

  const loadGeminiConfigSetting = useMemo(
    () =>
      loadGeminiConfig ??
      (runner && !geminiRunner
        ? async () => ({ enabled: false, apiKey: null, modelId: DEFAULT_GEMINI_MODEL_ID })
        : () => geminiAssistConfigStore.getConfig()),
    [geminiRunner, loadGeminiConfig, runner]
  );

  const executeRun = useMemo(() => runner ?? runMultiModelMealInputAssist, [runner]);
  const executeGemini = useMemo(() => geminiRunner ?? runGeminiComparisonCandidate, [geminiRunner]);

  const executePrewarm = useMemo(
    () => prewarmRunner ?? (() => prewarmMultiModelMealInputAssist()),
    [prewarmRunner]
  );

  const loadEnabledSettingRef = useRef(loadEnabledSetting);
  loadEnabledSettingRef.current = loadEnabledSetting;
  const loadGeminiConfigSettingRef = useRef(loadGeminiConfigSetting);
  loadGeminiConfigSettingRef.current = loadGeminiConfigSetting;
  const resolveBridgeAvailabilityRef = useRef(resolveBridgeAvailability);
  resolveBridgeAvailabilityRef.current = resolveBridgeAvailability;
  const executeRunRef = useRef(executeRun);
  executeRunRef.current = executeRun;
  const executeGeminiRef = useRef(executeGemini);
  executeGeminiRef.current = executeGemini;
  const executePrewarmRef = useRef(executePrewarm);
  executePrewarmRef.current = executePrewarm;

  const abortGemini = useCallback(() => {
    if (geminiAbortControllerRef.current) {
      geminiAbortControllerRef.current.abort();
      geminiAbortControllerRef.current = null;
    }
  }, []);

  const cancelActiveRequests = useCallback(() => {
    abortGemini();
    requestIdRef.current += 1;
    geminiRequestIdRef.current += 1;
    localRunningRef.current = false;
    geminiRunningRef.current = false;
    geminiAttemptPendingRef.current = false;
    isRunningRef.current = false;
  }, [abortGemini]);

  const resetSessionState = useCallback(() => {
    cancelActiveRequests();
    setIsRunning(false);
    setHasRun(false);
    setGeminiEnabled(false);
    setGeminiModelId(DEFAULT_GEMINI_MODEL_ID);
    setAvailability({ kind: 'enabled' });
    const emptyPredictions = createEmptyMultiModelPredictions('idle');
    predictionsRef.current = emptyPredictions;
    setPredictions(emptyPredictions);
    const initialSelection: MultiModelSelectionState = { kind: 'unselected' };
    selectionRef.current = initialSelection;
    setSelection(initialSelection);
    appliedMetadataRef.current = null;
    setAppliedMetadata(null);
    selectionChangesCountRef.current = 0;
    setSelectionChangesCount(0);
    visitedModelsRef.current = [];
    setVisitedModels([]);
    aiAppliedRef.current = createEmptyAiAppliedSnapshot();
    restoreBeforeAiRef.current = createEmptyAiAppliedSnapshot();
    draftTrackingRef.current = INITIAL_DRAFT_TRACKING;
    setDraftTracking(INITIAL_DRAFT_TRACKING);
  }, [cancelActiveRequests]);

  const resolveAssistAvailability = useCallback(
    async (
      targetReview: CaptureReviewState,
      generationId: number
    ): Promise<MultiModelAssistAvailability | null> => {
      if (!targetReview.photoUri.trim()) {
        return {
          kind: 'disabled',
          reasonCode: 'missing_photo',
          reason: '写真を確認できないため、AI候補を提案できません。',
        };
      }

      let enabled = false;
      try {
        enabled = await loadEnabledSettingRef.current();
      } catch (error) {
        console.warn('Failed to load AI input assist setting:', sanitizeLogObject(error));
        enabled = false;
      }

      if (requestIdRef.current !== generationId) {
        return null;
      }

      if (!enabled) {
        return {
          kind: 'disabled',
          reasonCode: 'setting_disabled',
          reason: '設定画面でAI入力補助をオンにすると利用できます。',
        };
      }

      const bridge = resolveBridgeAvailabilityRef.current();
      if (bridge.kind !== 'ready') {
        return {
          kind: 'disabled',
          reasonCode: 'runtime_unavailable',
          reason: bridge.reason,
        };
      }

      return { kind: 'enabled' };
    },
    []
  );

  const loadGeminiConfigSafe = useCallback(async (): Promise<GeminiAssistConfig> => {
    try {
      const loaded = await loadGeminiConfigSettingRef.current();
      return {
        enabled: loaded.enabled,
        apiKey: loaded.apiKey,
        modelId: normalizeGeminiModelId(loaded.modelId),
      };
    } catch (error) {
      console.warn('Failed to load Gemini assist config:', sanitizeLogObject(error));
      return { enabled: false, apiKey: null, modelId: DEFAULT_GEMINI_MODEL_ID };
    }
  }, []);

  const runGeminiAttempt = useCallback(
    async ({
      targetReview,
      sessionGenerationId,
      geminiGenerationId,
      controller,
      showImmediateRunning,
    }: {
      targetReview: CaptureReviewState;
      sessionGenerationId: number;
      geminiGenerationId: number;
      controller: AbortController;
      showImmediateRunning: boolean;
    }) => {
      let activeGeminiModelId = geminiModelIdRef.current || DEFAULT_GEMINI_MODEL_ID;
      const isCurrentAttempt = () =>
        requestIdRef.current === sessionGenerationId &&
        geminiRequestIdRef.current === geminiGenerationId &&
        !controller.signal.aborted;

      try {
        if (showImmediateRunning) {
          geminiRunningRef.current = true;
          isRunningRef.current = true;
          setIsRunning(true);
          const initialRunningPredictions: MultiModelPredictionsMap = {
            ...predictionsRef.current,
            gemini_flash_lite: createEmptyGeminiPredictionEntry('running', activeGeminiModelId),
          };
          predictionsRef.current = initialRunningPredictions;
          setPredictions(initialRunningPredictions);
        }

        const geminiConfig = await loadGeminiConfigSafe();
        if (!isCurrentAttempt()) {
          return;
        }

        activeGeminiModelId = normalizeGeminiModelId(geminiConfig.modelId);
        setGeminiModelId(activeGeminiModelId);

        const trimmedGeminiKey =
          geminiConfig.enabled && typeof geminiConfig.apiKey === 'string'
            ? geminiConfig.apiKey.trim()
            : '';
        const isGeminiActive = trimmedGeminiKey.length > 0;
        setGeminiEnabled(isGeminiActive);

        if (!isGeminiActive) {
          if (predictionsRef.current.gemini_flash_lite) {
            const restPredictions: MultiModelPredictionsMap = {
              cooking_method_9class: predictionsRef.current.cooking_method_9class,
              universal_dining_23class: predictionsRef.current.universal_dining_23class,
              personal_dual_dish: predictionsRef.current.personal_dual_dish,
            };
            predictionsRef.current = restPredictions;
            setPredictions(restPredictions);
          }
          return;
        }

        geminiRunningRef.current = true;
        isRunningRef.current = true;
        setIsRunning(true);

        const geminiRunningPredictions: MultiModelPredictionsMap = {
          ...predictionsRef.current,
          gemini_flash_lite: createEmptyGeminiPredictionEntry('running', activeGeminiModelId),
        };
        predictionsRef.current = geminiRunningPredictions;
        setPredictions(geminiRunningPredictions);

        const geminiEntry = await executeGeminiRef.current({
          photoUri: targetReview.photoUri,
          apiKey: trimmedGeminiKey,
          modelId: activeGeminiModelId,
          signal: controller.signal,
        });
        if (!isCurrentAttempt()) {
          return;
        }
        const mergedPredictions: MultiModelPredictionsMap = {
          ...predictionsRef.current,
          gemini_flash_lite: geminiEntry,
        };
        predictionsRef.current = mergedPredictions;
        setPredictions(mergedPredictions);
      } catch (error) {
        if (!isCurrentAttempt()) {
          return;
        }
        console.warn('Gemini assist failed:', sanitizeLogObject(error));
        const fallbackEntry = createEmptyGeminiPredictionEntry('error', activeGeminiModelId);
        fallbackEntry.errorCode = 'E_GEMINI_OFFLINE';
        fallbackEntry.errorMessage = 'Gemini 候補を取得できませんでした。';
        const mergedPredictions: MultiModelPredictionsMap = {
          ...predictionsRef.current,
          gemini_flash_lite: fallbackEntry,
        };
        predictionsRef.current = mergedPredictions;
        setPredictions(mergedPredictions);
      } finally {
        if (geminiAbortControllerRef.current === controller) {
          geminiAbortControllerRef.current = null;
        }
        if (
          requestIdRef.current === sessionGenerationId &&
          geminiRequestIdRef.current === geminiGenerationId
        ) {
          geminiAttemptPendingRef.current = false;
          geminiRunningRef.current = false;
          if (!localRunningRef.current) {
            isRunningRef.current = false;
            setIsRunning(false);
          }
        }
      }
    },
    [loadGeminiConfigSafe]
  );

  const runAssistForReview = useCallback(
    async (targetReview: CaptureReviewState) => {
      if (isRunningRef.current) {
        return;
      }

      abortGemini();
      const generationId = requestIdRef.current + 1;
      requestIdRef.current = generationId;
      const geminiGenerationId = geminiRequestIdRef.current + 1;
      geminiRequestIdRef.current = geminiGenerationId;
      geminiAttemptPendingRef.current = false;

      const resolvedAvailability = await resolveAssistAvailability(targetReview, generationId);
      if (!resolvedAvailability || requestIdRef.current !== generationId) {
        return;
      }

      if (resolvedAvailability.kind !== 'enabled') {
        setGeminiEnabled(false);
        setAvailability(resolvedAvailability);
        setIsRunning(false);
        return;
      }

      setAvailability({ kind: 'enabled' });
      setHasRun(true);

      const runningPredictions = createEmptyMultiModelPredictions('running');
      predictionsRef.current = runningPredictions;
      setPredictions(runningPredictions);

      localRunningRef.current = true;
      geminiRunningRef.current = false;
      isRunningRef.current = true;
      setIsRunning(true);

      const localPromise = (async () => {
        try {
          const request = buildMealInputAssistRequest(targetReview);
          const result = await executeRunRef.current(request, {
            capturedAtMs: targetReview.capturedAtMs,
            isStale: () => requestIdRef.current !== generationId,
          });

          if (requestIdRef.current !== generationId) {
            return;
          }

          const mergedPredictions: MultiModelPredictionsMap = {
            ...result.predictions,
            ...(predictionsRef.current.gemini_flash_lite
              ? { gemini_flash_lite: predictionsRef.current.gemini_flash_lite }
              : {}),
          };
          predictionsRef.current = mergedPredictions;
          setPredictions(mergedPredictions);
        } catch (error) {
          if (requestIdRef.current !== generationId) {
            return;
          }
          console.warn('Multi-model meal input assist failed:', sanitizeLogObject(error));
          const message = error instanceof Error ? error.message : '端末内解析に失敗しました。';
          const errorPredictions = createEmptyMultiModelPredictions('error');
          for (const localId of LOCAL_COMPARISON_MODEL_IDS) {
            errorPredictions[localId].errorCode = 'E_RUN_FAILED';
            errorPredictions[localId].errorMessage = message;
          }
          const mergedErrorPredictions: MultiModelPredictionsMap = {
            ...errorPredictions,
            ...(predictionsRef.current.gemini_flash_lite
              ? { gemini_flash_lite: predictionsRef.current.gemini_flash_lite }
              : {}),
          };
          predictionsRef.current = mergedErrorPredictions;
          setPredictions(mergedErrorPredictions);
        } finally {
          if (requestIdRef.current === generationId) {
            localRunningRef.current = false;
            if (!geminiRunningRef.current) {
              isRunningRef.current = false;
              setIsRunning(false);
            }
          }
        }
      })();

      const controller = new AbortController();
      geminiAbortControllerRef.current = controller;

      const geminiPromise = runGeminiAttempt({
        targetReview,
        sessionGenerationId: generationId,
        geminiGenerationId,
        controller,
        showImmediateRunning: false,
      });

      await Promise.all([localPromise, geminiPromise]);
    },
    [abortGemini, resolveAssistAvailability, runGeminiAttempt]
  );

  useEffect(() => {
    resetSessionState();

    const activeReview = captureReviewRef.current;
    if (!reviewKey || !activeReview) {
      return undefined;
    }

    if (!autoRun) {
      let cancelled = false;
      const generationId = requestIdRef.current;
      void resolveAssistAvailability(activeReview, generationId).then(
        async resolvedAvailability => {
          if (cancelled || !resolvedAvailability || requestIdRef.current !== generationId) {
            return;
          }
          setAvailability(resolvedAvailability);
          if (resolvedAvailability.kind === 'enabled') {
            const geminiConfig = await loadGeminiConfigSafe();
            if (!cancelled && requestIdRef.current === generationId) {
              setGeminiEnabled(
                Boolean(geminiConfig.enabled && geminiConfig.apiKey && geminiConfig.apiKey.trim())
              );
              setGeminiModelId(normalizeGeminiModelId(geminiConfig.modelId));
            }
          } else {
            setGeminiEnabled(false);
            setGeminiModelId(DEFAULT_GEMINI_MODEL_ID);
          }
        }
      );

      return () => {
        cancelled = true;
        cancelActiveRequests();
      };
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled && captureReviewRef.current) {
        void runAssistForReview(captureReviewRef.current);
      }
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      cancelActiveRequests();
    };
  }, [
    autoRun,
    cancelActiveRequests,
    loadGeminiConfigSafe,
    resetSessionState,
    resolveAssistAvailability,
    reviewKey,
    runAssistForReview,
  ]);

  const run = useCallback(async () => {
    const activeReview = captureReviewRef.current;
    if (!activeReview || isRunningRef.current) {
      return;
    }
    await runAssistForReview(activeReview);
  }, [runAssistForReview]);

  const retry = run;

  const retryGemini = useCallback(async () => {
    const activeReview = captureReviewRef.current;
    if (
      !activeReview ||
      availabilityRef.current.kind !== 'enabled' ||
      geminiRunningRef.current ||
      geminiAttemptPendingRef.current
    ) {
      return;
    }

    abortGemini();
    geminiAttemptPendingRef.current = true;
    const sessionGenerationId = requestIdRef.current;
    const geminiGenerationId = geminiRequestIdRef.current + 1;
    geminiRequestIdRef.current = geminiGenerationId;
    const controller = new AbortController();
    geminiAbortControllerRef.current = controller;

    await runGeminiAttempt({
      targetReview: activeReview,
      sessionGenerationId,
      geminiGenerationId,
      controller,
      showImmediateRunning: true,
    });
  }, [abortGemini, runGeminiAttempt]);

  const prewarm = useCallback(async () => {
    if (isRunningRef.current || isPrewarmingRef.current) {
      return;
    }

    isPrewarmingRef.current = true;
    setPrewarmStatus('running');

    try {
      const enabled = await loadEnabledSettingRef.current();
      if (!enabled) {
        setPrewarmStatus('idle');
        return;
      }

      const bridge = resolveBridgeAvailabilityRef.current();
      if (bridge.kind !== 'ready') {
        setPrewarmStatus('idle');
        return;
      }

      await executePrewarmRef.current();
      setPrewarmStatus('success');
    } catch {
      console.warn('Multi-model meal input assist prewarm failed.');
      setPrewarmStatus('error');
    } finally {
      isPrewarmingRef.current = false;
    }
  }, []);

  const getDraftSessionState = useCallback(
    (): MultiModelDraftSessionState => ({
      selection: selectionRef.current,
      draftTracking: draftTrackingRef.current,
      aiApplied: aiAppliedRef.current,
      restoreBeforeAi: restoreBeforeAiRef.current,
      appliedMetadata: appliedMetadataRef.current,
      selectionChangesCount: selectionChangesCountRef.current,
      visitedModels: visitedModelsRef.current,
    }),
    []
  );

  const commitDraftTransition = useCallback(
    (next: MultiModelDraftTransitionResult | null) => {
      if (!next) {
        return;
      }

      for (const change of next.changes) {
        onCaptureReviewChange(change.field, change.value);
      }

      aiAppliedRef.current = next.aiApplied;
      restoreBeforeAiRef.current = next.restoreBeforeAi;
      selectionRef.current = next.selection;
      setSelection(next.selection);
      draftTrackingRef.current = next.draftTracking;
      setDraftTracking(next.draftTracking);
      appliedMetadataRef.current = next.appliedMetadata;
      setAppliedMetadata(next.appliedMetadata);

      if (next.selectionChangesCount !== selectionChangesCountRef.current) {
        selectionChangesCountRef.current = next.selectionChangesCount;
        setSelectionChangesCount(next.selectionChangesCount);
      }
      if (next.visitedModels !== visitedModelsRef.current) {
        visitedModelsRef.current = next.visitedModels;
        setVisitedModels(next.visitedModels);
      }
    },
    [onCaptureReviewChange]
  );

  const adoptModel = useCallback(
    (modelId: ComparisonModelId) => {
      commitDraftTransition(
        transitionAdoptModel({
          modelId,
          captureReview: captureReviewRef.current,
          predictions: predictionsRef.current,
          state: getDraftSessionState(),
        })
      );
    },
    [commitDraftTransition, getDraftSessionState]
  );

  const selectNone = useCallback(() => {
    commitDraftTransition(
      transitionSelectNone({
        captureReview: captureReviewRef.current,
        state: getDraftSessionState(),
      })
    );
  }, [commitDraftTransition, getDraftSessionState]);

  const selectMealNameChip = useCallback(
    (suggestion: MealInputAssistTextSuggestion, rank: number) => {
      commitDraftTransition(
        transitionSelectMealNameChip({
          suggestion,
          rank,
          captureReview: captureReviewRef.current,
          state: getDraftSessionState(),
        })
      );
    },
    [commitDraftTransition, getDraftSessionState]
  );

  const selectCuisineChip = useCallback(
    (suggestion: MealInputAssistCuisineSuggestion) => {
      commitDraftTransition(
        transitionSelectCuisineChip({
          suggestion,
          captureReview: captureReviewRef.current,
          state: getDraftSessionState(),
        })
      );
    },
    [commitDraftTransition, getDraftSessionState]
  );

  const appendSkippedNoteDraft = useCallback(() => {
    commitDraftTransition(
      transitionAppendSkippedNoteDraft({
        captureReview: captureReviewRef.current,
        predictions: predictionsRef.current,
        state: getDraftSessionState(),
      })
    );
  }, [commitDraftTransition, getDraftSessionState]);

  const comparisonSnapshot = useMemo<MultiModelComparisonSnapshot | null>(() => {
    if (!captureReview) {
      return null;
    }
    return {
      captureSource: captureReview.source,
      photoTimestampMs: captureReview.capturedAtMs,
      availability,
      predictions,
      selection,
      selectionChangesCount,
      visitedModels,
      draftTracking,
    };
  }, [
    availability,
    captureReview,
    draftTracking,
    predictions,
    selection,
    selectionChangesCount,
    visitedModels,
  ]);

  return {
    availability,
    geminiEnabled,
    geminiModelId,
    hasRun,
    isRunning,
    predictions,
    selection,
    prewarmStatus,
    appliedMetadata,
    noteDraftSkippedManual: draftTracking.noteDraftSkippedManual,
    noteDraftManualAppended: draftTracking.noteDraftManualAppended,
    comparisonSnapshot,
    prewarm,
    run,
    retry,
    retryGemini,
    abortGemini,
    adoptModel,
    selectNone,
    selectMealNameChip,
    selectCuisineChip,
    appendSkippedNoteDraft,
  };
}
