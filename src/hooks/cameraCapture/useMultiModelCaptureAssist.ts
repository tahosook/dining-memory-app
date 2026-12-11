import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mergeAppliedMetadata } from '../../ai/mealInputAssist/appliedMetadata';
import {
  createEmptyMultiModelPredictions,
  getMultiModelBridgeAvailability,
  prewarmMultiModelMealInputAssist,
  runMultiModelMealInputAssist,
  type MultiModelMealAssistRunner,
  type MultiModelPredictionEntry,
  type MultiModelPredictionsMap,
} from '../../ai/mealInputAssist/multiModelMealAssistRunner';
import { buildMealInputAssistRequest } from '../../ai/mealInputAssist/request';
import type {
  AppliedMealInputAssistMetadata,
  MealInputAssistCuisineSuggestion,
  MealInputAssistPrewarmStatus,
  MealInputAssistTextSuggestion,
  MediaPipeClassifierModelId,
} from '../../ai/mealInputAssist/types';
import type { CuisineTypeOption } from '../../constants/MealOptions';
import { AppSettingsService } from '../../database/services/AppSettingsService';
import { sanitizeLogObject } from '../../utils/logSanitizer';
import type {
  CaptureReviewEditableField,
  CaptureReviewSource,
  CaptureReviewState,
} from './captureReviewState';

export type MultiModelAssistAvailability =
  | { kind: 'enabled' }
  | {
      kind: 'disabled';
      reasonCode: 'missing_photo' | 'setting_disabled' | 'runtime_unavailable';
      reason: string;
    };

export type MultiModelSelectionState =
  | { kind: 'unselected' }
  | { kind: 'adopted'; modelId: MediaPipeClassifierModelId; selectedMealNameRank: number | null }
  | { kind: 'explicit_none' };

export interface MultiModelDraftTracking {
  mealNameAutoFilledValue: string | null;
  mealNameSkippedManual: boolean;
  selectedMealNameRank: number | null;
  cuisineAutoFilledValue: CuisineTypeOption | null;
  cuisineSkippedManual: boolean;
  noteDraftAutoFilledValue: string | null;
  noteDraftSkippedManual: boolean;
  noteDraftManualAppended: boolean;
  noteDraftRolledBackOnSwitch: boolean;
}

export interface MultiModelComparisonSnapshot {
  captureSource: CaptureReviewSource;
  photoTimestampMs: number | null;
  availability: MultiModelAssistAvailability;
  predictions: MultiModelPredictionsMap;
  selection: MultiModelSelectionState;
  selectionChangesCount: number;
  visitedModels: MediaPipeClassifierModelId[];
  draftTracking: MultiModelDraftTracking;
}

interface AiAppliedDraftSnapshot {
  mealName: string | null;
  cuisineType: CuisineTypeOption | '' | null;
  noteDraft: string | null;
}

const INITIAL_DRAFT_TRACKING: MultiModelDraftTracking = {
  mealNameAutoFilledValue: null,
  mealNameSkippedManual: false,
  selectedMealNameRank: null,
  cuisineAutoFilledValue: null,
  cuisineSkippedManual: false,
  noteDraftAutoFilledValue: null,
  noteDraftSkippedManual: false,
  noteDraftManualAppended: false,
  noteDraftRolledBackOnSwitch: false,
};

function hasAdoptableSuggestions(entry: MultiModelPredictionEntry): boolean {
  if (entry.status !== 'success') {
    return false;
  }
  return (
    entry.suggestions.mealNames.length > 0 ||
    entry.suggestions.cuisineTypes.length > 0 ||
    Boolean(entry.suggestions.noteDraft)
  );
}

interface UseMultiModelCaptureAssistParams {
  captureReview: CaptureReviewState | null;
  onCaptureReviewChange: (field: CaptureReviewEditableField, value: string | boolean) => void;
  autoRun?: boolean;
  loadAiInputAssistEnabled?: () => Promise<boolean>;
  runner?: MultiModelMealAssistRunner;
  prewarmRunner?: () => Promise<void>;
  checkBridgeAvailability?: () => { kind: 'ready' } | { kind: 'unavailable'; reason: string };
}

export function useMultiModelCaptureAssist({
  captureReview,
  onCaptureReviewChange,
  autoRun = true,
  loadAiInputAssistEnabled,
  runner,
  prewarmRunner,
  checkBridgeAvailability,
}: UseMultiModelCaptureAssistParams) {
  const [availability, setAvailability] = useState<MultiModelAssistAvailability>({
    kind: 'enabled',
  });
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
  const [visitedModels, setVisitedModels] = useState<MediaPipeClassifierModelId[]>([]);
  const [draftTracking, setDraftTracking] =
    useState<MultiModelDraftTracking>(INITIAL_DRAFT_TRACKING);

  const requestIdRef = useRef(0);
  const isRunningRef = useRef(false);
  const isPrewarmingRef = useRef(false);
  const captureReviewRef = useRef<CaptureReviewState | null>(captureReview);
  captureReviewRef.current = captureReview;

  const predictionsRef = useRef<MultiModelPredictionsMap>(predictions);
  predictionsRef.current = predictions;

  const selectionRef = useRef<MultiModelSelectionState>(selection);
  selectionRef.current = selection;

  const aiAppliedRef = useRef<AiAppliedDraftSnapshot>({
    mealName: null,
    cuisineType: null,
    noteDraft: null,
  });
  const restoreBeforeAiRef = useRef<AiAppliedDraftSnapshot>({
    mealName: null,
    cuisineType: null,
    noteDraft: null,
  });
  const draftTrackingRef = useRef<MultiModelDraftTracking>(INITIAL_DRAFT_TRACKING);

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

  const executeRun = useMemo(() => runner ?? runMultiModelMealInputAssist, [runner]);

  const executePrewarm = useMemo(
    () => prewarmRunner ?? (() => prewarmMultiModelMealInputAssist()),
    [prewarmRunner]
  );

  const loadEnabledSettingRef = useRef(loadEnabledSetting);
  loadEnabledSettingRef.current = loadEnabledSetting;
  const resolveBridgeAvailabilityRef = useRef(resolveBridgeAvailability);
  resolveBridgeAvailabilityRef.current = resolveBridgeAvailability;
  const executeRunRef = useRef(executeRun);
  executeRunRef.current = executeRun;
  const executePrewarmRef = useRef(executePrewarm);
  executePrewarmRef.current = executePrewarm;

  const resetSessionState = useCallback(() => {
    requestIdRef.current += 1;
    isRunningRef.current = false;
    setIsRunning(false);
    setHasRun(false);
    setAvailability({ kind: 'enabled' });
    const emptyPredictions = createEmptyMultiModelPredictions('idle');
    predictionsRef.current = emptyPredictions;
    setPredictions(emptyPredictions);
    const initialSelection: MultiModelSelectionState = { kind: 'unselected' };
    selectionRef.current = initialSelection;
    setSelection(initialSelection);
    setAppliedMetadata(null);
    setSelectionChangesCount(0);
    setVisitedModels([]);
    aiAppliedRef.current = { mealName: null, cuisineType: null, noteDraft: null };
    restoreBeforeAiRef.current = { mealName: null, cuisineType: null, noteDraft: null };
    draftTrackingRef.current = INITIAL_DRAFT_TRACKING;
    setDraftTracking(INITIAL_DRAFT_TRACKING);
  }, []);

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

  const runAssistForReview = useCallback(
    async (targetReview: CaptureReviewState) => {
      if (isRunningRef.current) {
        return;
      }

      const generationId = requestIdRef.current + 1;
      requestIdRef.current = generationId;

      const resolvedAvailability = await resolveAssistAvailability(targetReview, generationId);
      if (!resolvedAvailability || requestIdRef.current !== generationId) {
        return;
      }

      if (resolvedAvailability.kind !== 'enabled') {
        setAvailability(resolvedAvailability);
        setIsRunning(false);
        return;
      }

      setAvailability({ kind: 'enabled' });
      setHasRun(true);
      const runningPredictions = createEmptyMultiModelPredictions('running');
      predictionsRef.current = runningPredictions;
      setPredictions(runningPredictions);
      isRunningRef.current = true;
      setIsRunning(true);

      try {
        const request = buildMealInputAssistRequest(targetReview);
        const result = await executeRunRef.current(request, {
          capturedAtMs: targetReview.capturedAtMs,
          isStale: () => requestIdRef.current !== generationId,
        });

        if (requestIdRef.current !== generationId) {
          return;
        }

        predictionsRef.current = result.predictions;
        setPredictions(result.predictions);
      } catch (error) {
        if (requestIdRef.current !== generationId) {
          return;
        }
        console.warn('Multi-model meal input assist failed:', sanitizeLogObject(error));
        const message = error instanceof Error ? error.message : '端末内解析に失敗しました。';
        const errorPredictions: MultiModelPredictionsMap = {
          cooking_method_9class: {
            ...createEmptyMultiModelPredictions('error').cooking_method_9class,
            errorCode: 'E_RUN_FAILED',
            errorMessage: message,
          },
          universal_dining_23class: {
            ...createEmptyMultiModelPredictions('error').universal_dining_23class,
            errorCode: 'E_RUN_FAILED',
            errorMessage: message,
          },
          personal_dual_dish: {
            ...createEmptyMultiModelPredictions('error').personal_dual_dish,
            errorCode: 'E_RUN_FAILED',
            errorMessage: message,
          },
        };
        predictionsRef.current = errorPredictions;
        setPredictions(errorPredictions);
      } finally {
        if (requestIdRef.current === generationId) {
          isRunningRef.current = false;
          setIsRunning(false);
        }
      }
    },
    [resolveAssistAvailability]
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
      void resolveAssistAvailability(activeReview, generationId).then(resolvedAvailability => {
        if (!cancelled && resolvedAvailability && requestIdRef.current === generationId) {
          setAvailability(resolvedAvailability);
        }
      });

      return () => {
        cancelled = true;
        requestIdRef.current += 1;
        isRunningRef.current = false;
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
      requestIdRef.current += 1;
      isRunningRef.current = false;
    };
  }, [autoRun, resetSessionState, resolveAssistAvailability, reviewKey, runAssistForReview]);

  const run = useCallback(async () => {
    const activeReview = captureReviewRef.current;
    if (!activeReview || isRunningRef.current) {
      return;
    }
    await runAssistForReview(activeReview);
  }, [runAssistForReview]);

  const retry = run;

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

  const commitDraftTracking = useCallback((next: MultiModelDraftTracking) => {
    draftTrackingRef.current = next;
    setDraftTracking(next);
  }, []);

  const adoptModel = useCallback(
    (modelId: MediaPipeClassifierModelId) => {
      const currentReview = captureReviewRef.current;
      const entry = predictionsRef.current[modelId];
      if (!currentReview || !entry || !hasAdoptableSuggestions(entry)) {
        return;
      }

      const previousSelection = selectionRef.current;
      const isDifferentSelection =
        previousSelection.kind !== 'adopted' || previousSelection.modelId !== modelId;
      if (isDifferentSelection) {
        setSelectionChangesCount(count => count + 1);
      }
      setVisitedModels(current => (current.includes(modelId) ? current : [...current, modelId]));

      const nextTracking: MultiModelDraftTracking = { ...draftTrackingRef.current };
      let nextAppliedMetadata: AppliedMealInputAssistMetadata | null = null;

      // 1. Meal Name (Top-1)
      const topMealName = entry.suggestions.mealNames[0] ?? null;
      const isMealNameAiOwned =
        aiAppliedRef.current.mealName !== null &&
        currentReview.mealName === aiAppliedRef.current.mealName;
      const canTouchMealName = !currentReview.mealName.trim() || isMealNameAiOwned;

      let selectedMealNameRank: number | null = null;
      if (canTouchMealName) {
        if (topMealName) {
          if (!isMealNameAiOwned) {
            restoreBeforeAiRef.current.mealName = currentReview.mealName;
          }
          if (currentReview.mealName !== topMealName.value) {
            onCaptureReviewChange('mealName', topMealName.value);
          }
          aiAppliedRef.current.mealName = topMealName.value;
          nextTracking.mealNameAutoFilledValue = topMealName.value;
          nextTracking.mealNameSkippedManual = false;
          nextTracking.selectedMealNameRank = 1;
          selectedMealNameRank = 1;
          nextAppliedMetadata = mergeAppliedMetadata(
            nextAppliedMetadata,
            'mealName',
            topMealName.source,
            topMealName.confidence
          );
        } else {
          if (aiAppliedRef.current.mealName !== null) {
            onCaptureReviewChange('mealName', restoreBeforeAiRef.current.mealName ?? '');
          }
          aiAppliedRef.current.mealName = null;
          restoreBeforeAiRef.current.mealName = null;
          nextTracking.selectedMealNameRank = null;
        }
      } else {
        aiAppliedRef.current.mealName = null;
        restoreBeforeAiRef.current.mealName = null;
        if (topMealName) {
          nextTracking.mealNameSkippedManual = true;
        }
        nextTracking.selectedMealNameRank = null;
      }

      // 2. Cuisine Type (Top-1)
      const topCuisine = entry.suggestions.cuisineTypes[0] ?? null;
      const isCuisineAiOwned =
        aiAppliedRef.current.cuisineType !== null &&
        currentReview.cuisineType === aiAppliedRef.current.cuisineType;
      const canTouchCuisine = !currentReview.cuisineType || isCuisineAiOwned;

      if (canTouchCuisine) {
        if (topCuisine) {
          if (!isCuisineAiOwned) {
            restoreBeforeAiRef.current.cuisineType = currentReview.cuisineType;
          }
          if (currentReview.cuisineType !== topCuisine.value) {
            onCaptureReviewChange('cuisineType', topCuisine.value);
          }
          aiAppliedRef.current.cuisineType = topCuisine.value;
          nextTracking.cuisineAutoFilledValue = topCuisine.value;
          nextTracking.cuisineSkippedManual = false;
          nextAppliedMetadata = mergeAppliedMetadata(
            nextAppliedMetadata,
            'cuisineType',
            topCuisine.source,
            topCuisine.confidence
          );
        } else {
          if (aiAppliedRef.current.cuisineType !== null) {
            onCaptureReviewChange('cuisineType', restoreBeforeAiRef.current.cuisineType ?? '');
          }
          aiAppliedRef.current.cuisineType = null;
          restoreBeforeAiRef.current.cuisineType = null;
        }
      } else {
        aiAppliedRef.current.cuisineType = null;
        restoreBeforeAiRef.current.cuisineType = null;
        if (topCuisine) {
          nextTracking.cuisineSkippedManual = true;
        }
      }

      // 3. noteDraft (personal_dual_dish only)
      const nextNoteDraft =
        modelId === 'personal_dual_dish' ? (entry.suggestions.noteDraft ?? null) : null;
      const isNoteAiOwned =
        aiAppliedRef.current.noteDraft !== null &&
        currentReview.notes === aiAppliedRef.current.noteDraft;
      const canTouchNotes = !currentReview.notes.trim() || isNoteAiOwned;

      if (canTouchNotes) {
        if (nextNoteDraft) {
          if (!isNoteAiOwned) {
            restoreBeforeAiRef.current.noteDraft = currentReview.notes;
          }
          if (currentReview.notes !== nextNoteDraft.value) {
            onCaptureReviewChange('notes', nextNoteDraft.value);
          }
          aiAppliedRef.current.noteDraft = nextNoteDraft.value;
          nextTracking.noteDraftAutoFilledValue = nextNoteDraft.value;
          nextTracking.noteDraftSkippedManual = false;
          nextTracking.noteDraftRolledBackOnSwitch = false;
          nextAppliedMetadata = mergeAppliedMetadata(
            nextAppliedMetadata,
            'notes',
            nextNoteDraft.source,
            nextNoteDraft.confidence
          );
        } else {
          if (aiAppliedRef.current.noteDraft !== null) {
            onCaptureReviewChange('notes', restoreBeforeAiRef.current.noteDraft ?? '');
            nextTracking.noteDraftRolledBackOnSwitch = true;
          }
          aiAppliedRef.current.noteDraft = null;
          restoreBeforeAiRef.current.noteDraft = null;
          nextTracking.noteDraftSkippedManual = false;
        }
      } else {
        aiAppliedRef.current.noteDraft = null;
        restoreBeforeAiRef.current.noteDraft = null;
        if (nextNoteDraft) {
          nextTracking.noteDraftSkippedManual = true;
        }
      }

      const nextSelection: MultiModelSelectionState = {
        kind: 'adopted',
        modelId,
        selectedMealNameRank,
      };
      selectionRef.current = nextSelection;
      setSelection(nextSelection);
      commitDraftTracking(nextTracking);
      setAppliedMetadata(nextAppliedMetadata);
    },
    [commitDraftTracking, onCaptureReviewChange]
  );

  const selectNone = useCallback(() => {
    const currentReview = captureReviewRef.current;
    const previousSelection = selectionRef.current;
    if (previousSelection.kind !== 'explicit_none') {
      setSelectionChangesCount(count => count + 1);
    }

    const nextTracking: MultiModelDraftTracking = { ...draftTrackingRef.current };

    if (currentReview) {
      if (
        aiAppliedRef.current.mealName !== null &&
        currentReview.mealName === aiAppliedRef.current.mealName
      ) {
        onCaptureReviewChange('mealName', restoreBeforeAiRef.current.mealName ?? '');
      }
      if (
        aiAppliedRef.current.cuisineType !== null &&
        currentReview.cuisineType === aiAppliedRef.current.cuisineType
      ) {
        onCaptureReviewChange('cuisineType', restoreBeforeAiRef.current.cuisineType ?? '');
      }
      if (
        aiAppliedRef.current.noteDraft !== null &&
        currentReview.notes === aiAppliedRef.current.noteDraft
      ) {
        onCaptureReviewChange('notes', restoreBeforeAiRef.current.noteDraft ?? '');
        nextTracking.noteDraftRolledBackOnSwitch = true;
      }
    }

    aiAppliedRef.current = { mealName: null, cuisineType: null, noteDraft: null };
    restoreBeforeAiRef.current = { mealName: null, cuisineType: null, noteDraft: null };
    nextTracking.selectedMealNameRank = null;
    nextTracking.noteDraftSkippedManual = false;

    const nextSelection: MultiModelSelectionState = { kind: 'explicit_none' };
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
    commitDraftTracking(nextTracking);
    setAppliedMetadata(null);
  }, [commitDraftTracking, onCaptureReviewChange]);

  const selectMealNameChip = useCallback(
    (suggestion: MealInputAssistTextSuggestion, rank: number) => {
      const currentReview = captureReviewRef.current;
      const currentSelection = selectionRef.current;
      if (currentSelection.kind !== 'adopted') {
        return;
      }

      if (currentReview) {
        const isMealNameAiOwned =
          aiAppliedRef.current.mealName !== null &&
          currentReview.mealName === aiAppliedRef.current.mealName;
        if (!isMealNameAiOwned) {
          restoreBeforeAiRef.current.mealName = currentReview.mealName;
        }
      } else if (restoreBeforeAiRef.current.mealName === null) {
        restoreBeforeAiRef.current.mealName = '';
      }

      onCaptureReviewChange('mealName', suggestion.value);
      aiAppliedRef.current.mealName = suggestion.value;

      const nextSelection: MultiModelSelectionState = {
        ...currentSelection,
        selectedMealNameRank: rank,
      };
      selectionRef.current = nextSelection;
      setSelection(nextSelection);

      commitDraftTracking({
        ...draftTrackingRef.current,
        mealNameAutoFilledValue: suggestion.value,
        mealNameSkippedManual: false,
        selectedMealNameRank: rank,
      });

      setAppliedMetadata(current =>
        mergeAppliedMetadata(current, 'mealName', suggestion.source, suggestion.confidence)
      );
    },
    [commitDraftTracking, onCaptureReviewChange]
  );

  const selectCuisineChip = useCallback(
    (suggestion: MealInputAssistCuisineSuggestion) => {
      const currentReview = captureReviewRef.current;
      if (selectionRef.current.kind !== 'adopted') {
        return;
      }

      if (currentReview) {
        const isCuisineAiOwned =
          aiAppliedRef.current.cuisineType !== null &&
          currentReview.cuisineType === aiAppliedRef.current.cuisineType;
        if (!isCuisineAiOwned) {
          restoreBeforeAiRef.current.cuisineType = currentReview.cuisineType;
        }
      } else if (restoreBeforeAiRef.current.cuisineType === null) {
        restoreBeforeAiRef.current.cuisineType = '';
      }

      onCaptureReviewChange('cuisineType', suggestion.value);
      aiAppliedRef.current.cuisineType = suggestion.value;

      commitDraftTracking({
        ...draftTrackingRef.current,
        cuisineAutoFilledValue: suggestion.value,
        cuisineSkippedManual: false,
      });

      setAppliedMetadata(current =>
        mergeAppliedMetadata(current, 'cuisineType', suggestion.source, suggestion.confidence)
      );
    },
    [commitDraftTracking, onCaptureReviewChange]
  );

  const appendSkippedNoteDraft = useCallback(() => {
    const currentReview = captureReviewRef.current;
    const currentSelection = selectionRef.current;
    if (
      !currentReview ||
      currentSelection.kind !== 'adopted' ||
      currentSelection.modelId !== 'personal_dual_dish'
    ) {
      return;
    }

    const noteDraft = predictionsRef.current.personal_dual_dish.suggestions.noteDraft;
    const draftValue = noteDraft?.value.trim();
    if (!noteDraft || !draftValue) {
      return;
    }

    const currentNotes = currentReview.notes.trim();
    if (!currentNotes.includes(draftValue)) {
      const nextNotes = currentNotes ? `${currentNotes}\n\n${draftValue}` : draftValue;
      onCaptureReviewChange('notes', nextNotes);
    }

    commitDraftTracking({
      ...draftTrackingRef.current,
      noteDraftAutoFilledValue: draftValue,
      noteDraftManualAppended: true,
    });

    setAppliedMetadata(current =>
      mergeAppliedMetadata(current, 'notes', noteDraft.source, noteDraft.confidence)
    );
  }, [commitDraftTracking, onCaptureReviewChange]);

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
    adoptModel,
    selectNone,
    selectMealNameChip,
    selectCuisineChip,
    appendSkippedNoteDraft,
  };
}
