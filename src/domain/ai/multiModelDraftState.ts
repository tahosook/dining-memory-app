import type { CuisineTypeOption } from '../../constants/MealOptions';
import type { ComparisonModelId } from './comparisonModelIds';
import {
  hasAdoptableSuggestions,
  mergeAppliedMetadata,
  type AppliedMealInputAssistMetadata,
  type CaptureReviewEditableField,
  type CaptureReviewState,
  type MealInputAssistCuisineSuggestion,
  type MealInputAssistField,
  type MealInputAssistTextSuggestion,
  type MultiModelDraftTracking,
  type MultiModelPredictionsMap,
  type MultiModelSelectionState,
} from './multiModelAssistTypes';

export interface AiAppliedDraftSnapshot {
  mealName: string | null;
  cuisineType: CuisineTypeOption | '' | null;
  noteDraft: string | null;
}

export interface FieldDraftChange {
  field: CaptureReviewEditableField;
  value: string;
}

export interface MultiModelDraftSessionState {
  selection: MultiModelSelectionState;
  draftTracking: MultiModelDraftTracking;
  aiApplied: AiAppliedDraftSnapshot;
  restoreBeforeAi: AiAppliedDraftSnapshot;
  appliedMetadata: AppliedMealInputAssistMetadata | null;
  selectionChangesCount: number;
  visitedModels: ComparisonModelId[];
}

export interface MultiModelDraftTransitionResult extends MultiModelDraftSessionState {
  changes: FieldDraftChange[];
}

export const INITIAL_DRAFT_TRACKING: MultiModelDraftTracking = {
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

export function createEmptyAiAppliedSnapshot(): AiAppliedDraftSnapshot {
  return {
    mealName: null,
    cuisineType: null,
    noteDraft: null,
  };
}

interface FieldAdoptionOutcome<TValue extends string> {
  appliedValue: TValue | null;
  skippedManual: boolean;
  rolledBack: boolean;
  nextAiApplied: TValue | '' | null;
  nextRestoreValue: TValue | '' | null;
  nextMetadata: AppliedMealInputAssistMetadata | null;
}

function applyFieldCandidate<TValue extends string>(params: {
  reviewField: CaptureReviewEditableField;
  metadataField: MealInputAssistField;
  currentValue: TValue | '';
  requireTrimForEmpty: boolean;
  currentAiApplied: TValue | '' | null;
  currentRestoreValue: TValue | '' | null;
  candidate: MealInputAssistTextSuggestion<TValue> | null;
  currentMetadata: AppliedMealInputAssistMetadata | null;
  changes: FieldDraftChange[];
}): FieldAdoptionOutcome<TValue> {
  const {
    reviewField,
    metadataField,
    currentValue,
    requireTrimForEmpty,
    currentAiApplied,
    currentRestoreValue,
    candidate,
    currentMetadata,
    changes,
  } = params;

  const isAiOwned = currentAiApplied !== null && currentValue === currentAiApplied;
  const isEmpty = requireTrimForEmpty ? !currentValue.trim() : !currentValue;
  const canTouch = isEmpty || isAiOwned;

  if (!canTouch) {
    return {
      appliedValue: null,
      skippedManual: Boolean(candidate),
      rolledBack: false,
      nextAiApplied: null,
      nextRestoreValue: null,
      nextMetadata: currentMetadata,
    };
  }

  if (candidate) {
    const nextRestoreValue = isAiOwned ? currentRestoreValue : currentValue;
    if (currentValue !== candidate.value) {
      changes.push({ field: reviewField, value: candidate.value });
    }
    return {
      appliedValue: candidate.value,
      skippedManual: false,
      rolledBack: false,
      nextAiApplied: candidate.value,
      nextRestoreValue,
      nextMetadata: mergeAppliedMetadata(
        currentMetadata,
        metadataField,
        candidate.source,
        candidate.confidence
      ),
    };
  }

  if (currentAiApplied !== null) {
    changes.push({ field: reviewField, value: currentRestoreValue ?? '' });
  }

  return {
    appliedValue: null,
    skippedManual: false,
    rolledBack: currentAiApplied !== null,
    nextAiApplied: null,
    nextRestoreValue: null,
    nextMetadata: currentMetadata,
  };
}

/**
 * Pure transition for `adoptModel`: applies top-1 mealName, top-1 cuisineType, and noteDraft
 * from the target model while preserving user-entered fields and rollback state.
 */
export function transitionAdoptModel(params: {
  modelId: ComparisonModelId;
  captureReview: CaptureReviewState | null;
  predictions: MultiModelPredictionsMap;
  state: MultiModelDraftSessionState;
}): MultiModelDraftTransitionResult | null {
  const { modelId, captureReview, predictions, state } = params;
  const entry = predictions[modelId];
  if (!captureReview || !entry || !hasAdoptableSuggestions(entry)) {
    return null;
  }

  const isDifferentSelection =
    state.selection.kind !== 'adopted' || state.selection.modelId !== modelId;
  const selectionChangesCount = isDifferentSelection
    ? state.selectionChangesCount + 1
    : state.selectionChangesCount;
  const visitedModels = state.visitedModels.includes(modelId)
    ? state.visitedModels
    : [...state.visitedModels, modelId];

  const changes: FieldDraftChange[] = [];
  const nextTracking: MultiModelDraftTracking = { ...state.draftTracking };

  const mealOutcome = applyFieldCandidate<string>({
    reviewField: 'mealName',
    metadataField: 'mealName',
    currentValue: captureReview.mealName,
    requireTrimForEmpty: true,
    currentAiApplied: state.aiApplied.mealName,
    currentRestoreValue: state.restoreBeforeAi.mealName,
    candidate: entry.suggestions.mealNames[0] ?? null,
    currentMetadata: null,
    changes,
  });

  let selectedMealNameRank: number | null = null;
  if (mealOutcome.appliedValue !== null) {
    nextTracking.mealNameAutoFilledValue = mealOutcome.appliedValue;
    nextTracking.mealNameSkippedManual = false;
    nextTracking.selectedMealNameRank = 1;
    selectedMealNameRank = 1;
  } else {
    if (mealOutcome.skippedManual) {
      nextTracking.mealNameSkippedManual = true;
    }
    nextTracking.selectedMealNameRank = null;
  }

  const cuisineOutcome = applyFieldCandidate<CuisineTypeOption>({
    reviewField: 'cuisineType',
    metadataField: 'cuisineType',
    currentValue: captureReview.cuisineType,
    requireTrimForEmpty: false,
    currentAiApplied: state.aiApplied.cuisineType,
    currentRestoreValue: state.restoreBeforeAi.cuisineType,
    candidate: entry.suggestions.cuisineTypes[0] ?? null,
    currentMetadata: mealOutcome.nextMetadata,
    changes,
  });

  if (cuisineOutcome.appliedValue !== null) {
    nextTracking.cuisineAutoFilledValue = cuisineOutcome.appliedValue;
    nextTracking.cuisineSkippedManual = false;
  } else if (cuisineOutcome.skippedManual) {
    nextTracking.cuisineSkippedManual = true;
  }

  const noteOutcome = applyFieldCandidate<string>({
    reviewField: 'notes',
    metadataField: 'notes',
    currentValue: captureReview.notes,
    requireTrimForEmpty: true,
    currentAiApplied: state.aiApplied.noteDraft,
    currentRestoreValue: state.restoreBeforeAi.noteDraft,
    candidate: entry.suggestions.noteDraft ?? null,
    currentMetadata: cuisineOutcome.nextMetadata,
    changes,
  });

  if (noteOutcome.appliedValue !== null) {
    nextTracking.noteDraftAutoFilledValue = noteOutcome.appliedValue;
    nextTracking.noteDraftSkippedManual = false;
    nextTracking.noteDraftRolledBackOnSwitch = false;
  } else if (noteOutcome.skippedManual) {
    nextTracking.noteDraftSkippedManual = true;
  } else {
    if (noteOutcome.rolledBack) {
      nextTracking.noteDraftRolledBackOnSwitch = true;
    }
    nextTracking.noteDraftSkippedManual = false;
  }

  return {
    changes,
    selection: {
      kind: 'adopted',
      modelId,
      selectedMealNameRank,
    },
    draftTracking: nextTracking,
    aiApplied: {
      mealName: mealOutcome.nextAiApplied,
      cuisineType: cuisineOutcome.nextAiApplied,
      noteDraft: noteOutcome.nextAiApplied,
    },
    restoreBeforeAi: {
      mealName: mealOutcome.nextRestoreValue,
      cuisineType: cuisineOutcome.nextRestoreValue,
      noteDraft: noteOutcome.nextRestoreValue,
    },
    appliedMetadata: noteOutcome.nextMetadata,
    selectionChangesCount,
    visitedModels,
  };
}

/**
 * Pure transition for `selectNone`: rolls back AI-owned draft fields to pre-AI values
 * while leaving user-modified fields intact.
 */
export function transitionSelectNone(params: {
  captureReview: CaptureReviewState | null;
  state: MultiModelDraftSessionState;
}): MultiModelDraftTransitionResult {
  const { captureReview, state } = params;
  const selectionChangesCount =
    state.selection.kind !== 'explicit_none'
      ? state.selectionChangesCount + 1
      : state.selectionChangesCount;

  const changes: FieldDraftChange[] = [];
  const nextTracking: MultiModelDraftTracking = { ...state.draftTracking };

  if (captureReview) {
    if (state.aiApplied.mealName !== null && captureReview.mealName === state.aiApplied.mealName) {
      changes.push({ field: 'mealName', value: state.restoreBeforeAi.mealName ?? '' });
    }
    if (
      state.aiApplied.cuisineType !== null &&
      captureReview.cuisineType === state.aiApplied.cuisineType
    ) {
      changes.push({ field: 'cuisineType', value: state.restoreBeforeAi.cuisineType ?? '' });
    }
    if (state.aiApplied.noteDraft !== null && captureReview.notes === state.aiApplied.noteDraft) {
      changes.push({ field: 'notes', value: state.restoreBeforeAi.noteDraft ?? '' });
      nextTracking.noteDraftRolledBackOnSwitch = true;
    }
  }

  nextTracking.selectedMealNameRank = null;
  nextTracking.noteDraftSkippedManual = false;

  return {
    changes,
    selection: { kind: 'explicit_none' },
    draftTracking: nextTracking,
    aiApplied: createEmptyAiAppliedSnapshot(),
    restoreBeforeAi: createEmptyAiAppliedSnapshot(),
    appliedMetadata: null,
    selectionChangesCount,
    visitedModels: state.visitedModels,
  };
}

/**
 * Pure transition for selecting a mealName suggestion chip within an adopted model.
 */
export function transitionSelectMealNameChip(params: {
  suggestion: MealInputAssistTextSuggestion;
  rank: number;
  captureReview: CaptureReviewState | null;
  state: MultiModelDraftSessionState;
}): MultiModelDraftTransitionResult | null {
  const { suggestion, rank, captureReview, state } = params;
  if (state.selection.kind !== 'adopted') {
    return null;
  }

  let nextRestoreMealName = state.restoreBeforeAi.mealName;
  if (captureReview) {
    const isMealNameAiOwned =
      state.aiApplied.mealName !== null && captureReview.mealName === state.aiApplied.mealName;
    if (!isMealNameAiOwned) {
      nextRestoreMealName = captureReview.mealName;
    }
  } else if (nextRestoreMealName === null) {
    nextRestoreMealName = '';
  }

  return {
    changes: [{ field: 'mealName', value: suggestion.value }],
    selection: {
      ...state.selection,
      selectedMealNameRank: rank,
    },
    draftTracking: {
      ...state.draftTracking,
      mealNameAutoFilledValue: suggestion.value,
      mealNameSkippedManual: false,
      selectedMealNameRank: rank,
    },
    aiApplied: {
      ...state.aiApplied,
      mealName: suggestion.value,
    },
    restoreBeforeAi: {
      ...state.restoreBeforeAi,
      mealName: nextRestoreMealName,
    },
    appliedMetadata: mergeAppliedMetadata(
      state.appliedMetadata,
      'mealName',
      suggestion.source,
      suggestion.confidence
    ),
    selectionChangesCount: state.selectionChangesCount,
    visitedModels: state.visitedModels,
  };
}

/**
 * Pure transition for selecting a cuisineType suggestion chip within an adopted model.
 */
export function transitionSelectCuisineChip(params: {
  suggestion: MealInputAssistCuisineSuggestion;
  captureReview: CaptureReviewState | null;
  state: MultiModelDraftSessionState;
}): MultiModelDraftTransitionResult | null {
  const { suggestion, captureReview, state } = params;
  if (state.selection.kind !== 'adopted') {
    return null;
  }

  let nextRestoreCuisine = state.restoreBeforeAi.cuisineType;
  if (captureReview) {
    const isCuisineAiOwned =
      state.aiApplied.cuisineType !== null &&
      captureReview.cuisineType === state.aiApplied.cuisineType;
    if (!isCuisineAiOwned) {
      nextRestoreCuisine = captureReview.cuisineType;
    }
  } else if (nextRestoreCuisine === null) {
    nextRestoreCuisine = '';
  }

  return {
    changes: [{ field: 'cuisineType', value: suggestion.value }],
    selection: state.selection,
    draftTracking: {
      ...state.draftTracking,
      cuisineAutoFilledValue: suggestion.value,
      cuisineSkippedManual: false,
    },
    aiApplied: {
      ...state.aiApplied,
      cuisineType: suggestion.value,
    },
    restoreBeforeAi: {
      ...state.restoreBeforeAi,
      cuisineType: nextRestoreCuisine,
    },
    appliedMetadata: mergeAppliedMetadata(
      state.appliedMetadata,
      'cuisineType',
      suggestion.source,
      suggestion.confidence
    ),
    selectionChangesCount: state.selectionChangesCount,
    visitedModels: state.visitedModels,
  };
}

/**
 * Pure transition for appending a skipped noteDraft to existing manual notes.
 */
export function transitionAppendSkippedNoteDraft(params: {
  captureReview: CaptureReviewState | null;
  predictions: MultiModelPredictionsMap;
  state: MultiModelDraftSessionState;
}): MultiModelDraftTransitionResult | null {
  const { captureReview, predictions, state } = params;
  if (!captureReview || state.selection.kind !== 'adopted') {
    return null;
  }

  const noteDraft = predictions[state.selection.modelId]?.suggestions.noteDraft;
  const draftValue = noteDraft?.value.trim();
  if (!noteDraft || !draftValue) {
    return null;
  }

  const changes: FieldDraftChange[] = [];
  const currentNotes = captureReview.notes.trim();
  if (!currentNotes.includes(draftValue)) {
    const nextNotes = currentNotes ? `${currentNotes}\n\n${draftValue}` : draftValue;
    changes.push({ field: 'notes', value: nextNotes });
  }

  return {
    changes,
    selection: state.selection,
    draftTracking: {
      ...state.draftTracking,
      noteDraftAutoFilledValue: draftValue,
      noteDraftManualAppended: true,
    },
    aiApplied: state.aiApplied,
    restoreBeforeAi: state.restoreBeforeAi,
    appliedMetadata: mergeAppliedMetadata(
      state.appliedMetadata,
      'notes',
      noteDraft.source,
      noteDraft.confidence
    ),
    selectionChangesCount: state.selectionChangesCount,
    visitedModels: state.visitedModels,
  };
}
