import {
  MEDIAPIPE_CLASSIFIER_MODEL_IDS,
  type MediaPipeClassifierModelId,
} from './mediapipeModelIds';
import { GEMINI_COMPARISON_MODEL_ID, type ComparisonModelId } from './comparisonModelIds';
import type { MultiModelTopRawLabels } from '../../ai/mealInputAssist/mediapipeStaticImageNormalizer';
import type {
  MultiModelPredictionEntry,
  MultiModelSlotStatus,
} from '../../ai/mealInputAssist/multiModelMealAssistRunner';
import type { MealInputAssistSuggestions } from '../../ai/mealInputAssist/types';
import type { CuisineTypeOption } from '../../constants/MealOptions';
import type {
  CaptureReviewSource,
  CaptureReviewState,
} from '../../hooks/cameraCapture/captureReviewState';
import type {
  MultiModelAssistAvailability,
  MultiModelDraftTracking,
} from '../../hooks/cameraCapture/useMultiModelCaptureAssist';
import { sanitizeTextForLog } from '../../utils/logSanitizer';

export const AI_COMPARISON_LOG_SCHEMA_VERSION = 1;

export type AiComparisonCaptureSource = CaptureReviewSource | 'edit';

export type AiComparisonRecordOrigin =
  'capture_only' | 'capture_overwritten_by_edit' | 'edit_only_no_capture_log';

export type AiComparisonSelectionOutcome =
  | 'adopted_cooking_method_9class'
  | 'adopted_universal_dining_23class'
  | 'adopted_personal_dual_dish'
  | 'adopted_gemini_flash_lite'
  | 'explicit_none'
  | 'implicit_none';

export interface ComparisonPredictionEntryLike {
  modelId: ComparisonModelId;
  modelVersion: string;
  status: MultiModelSlotStatus;
  latencyMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  suggestions: MealInputAssistSuggestions;
  topRawLabels: MultiModelTopRawLabels | null;
  derivedScene: string | null;
}

export type ComparisonPredictionsMapInput = Record<
  MediaPipeClassifierModelId,
  MultiModelPredictionEntry
> & {
  gemini_flash_lite?: ComparisonPredictionEntryLike | null;
};

export type ComparisonSelectionStateInput =
  | { kind: 'unselected' }
  | { kind: 'adopted'; modelId: ComparisonModelId; selectedMealNameRank: number | null }
  | { kind: 'explicit_none' };

export interface ComparisonSnapshotInput {
  captureSource: CaptureReviewSource;
  photoTimestampMs: number | null;
  availability: MultiModelAssistAvailability;
  predictions: ComparisonPredictionsMapInput;
  selection: ComparisonSelectionStateInput;
  selectionChangesCount: number;
  visitedModels: readonly ComparisonModelId[];
  draftTracking: MultiModelDraftTracking;
}

export type SerializedPredictionsMap = Record<
  MediaPipeClassifierModelId,
  SerializedModelPrediction
> & {
  gemini_flash_lite?: SerializedModelPrediction;
};

export type MealNameDraftOutcomeStatus =
  | 'kept_top1'
  | 'kept_chip'
  | 'edited'
  | 'deleted'
  | 'skipped_manual_exists'
  | 'manual_only'
  | 'blank_auto_named';

export type CuisineDraftOutcomeStatus =
  'kept_as_is' | 'edited' | 'deleted' | 'skipped_manual_exists' | 'manual_only' | 'unset';

export type NoteDraftOutcomeStatus =
  | 'kept_as_is'
  | 'edited_appended'
  | 'edited_modified'
  | 'deleted'
  | 'skipped_manual_exists'
  | 'manual_appended_after_skip'
  | 'rolled_back_on_switch'
  | 'not_applicable';

export interface SerializedModelPrediction {
  modelVersion: string;
  status: MultiModelSlotStatus;
  latencyMs: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  topRawLabels: MultiModelTopRawLabels | null;
  derivedScene?: string | null;
  suggestedMealNames: string[];
  suggestedCuisineType: CuisineTypeOption | null;
  suggestedNoteDraft: string | null;
}

export interface MealNameDraftOutcome {
  status: MealNameDraftOutcomeStatus;
  autoFilledValue: string | null;
  finalValue: string;
  finalWasBlank: boolean;
  similarity: number | null;
}

export interface CuisineDraftOutcome {
  status: CuisineDraftOutcomeStatus;
  autoFilledValue: CuisineTypeOption | null;
  finalValue: CuisineTypeOption | null;
}

export interface NoteDraftOutcome {
  status: NoteDraftOutcomeStatus;
  wasAutoFilled: boolean;
  wasRolledBackOnSwitch: boolean;
  draftLength: number | null;
  finalNotesLength: number;
  similarity: number | null;
}

export interface AiComparisonLogRecord {
  schemaVersion: number;
  id: string;
  recordedAt: number;
  mealId: string;
  captureSource: AiComparisonCaptureSource;
  recordOrigin: AiComparisonRecordOrigin;
  editedAfterCapture: boolean;
  editedAt: number | null;
  editCount: number;
  initialSelectionOutcome: AiComparisonSelectionOutcome | null;
  predictions: SerializedPredictionsMap;
  selection: {
    outcome: AiComparisonSelectionOutcome;
    adoptedModelId: ComparisonModelId | null;
    selectedMealNameRank: number | null;
    selectionChangesCount: number;
    visitedModels: ComparisonModelId[];
  };
  draftOutcomes: {
    mealName: MealNameDraftOutcome;
    cuisine: CuisineDraftOutcome;
    noteDraft: NoteDraftOutcome;
  };
  finalMeta: {
    isHomemade: boolean;
    hasNotes: boolean;
  };
}

export interface BuildAiComparisonLogInput {
  id: string;
  recordedAt: number;
  mealId: string;
  finalReview: {
    source: AiComparisonCaptureSource;
    mealName: string;
    cuisineType: CaptureReviewState['cuisineType'];
    notes: string;
    isHomemade: boolean;
  };
  snapshot: ComparisonSnapshotInput;
  recordOrigin?: AiComparisonRecordOrigin;
  editedAfterCapture?: boolean;
  editedAt?: number | null;
  editCount?: number;
  initialSelectionOutcome?: AiComparisonSelectionOutcome | null;
}

/**
 * Computes normalized Levenshtein similarity in [0, 1] rounded to 2 decimal places.
 */
export function computeNormalizedSimilarity(left: string, right: string): number {
  const a = left.trim();
  const b = right.trim();
  if (a === b) {
    return 1;
  }
  if (a.length === 0 || b.length === 0) {
    return 0;
  }

  // Ensure `short` is the shorter string to minimize memory allocation.
  const [shortStr, longStr] = a.length <= b.length ? [a, b] : [b, a];
  const shortLen = shortStr.length;
  const longLen = longStr.length;

  let prevRow = new Array<number>(shortLen + 1);
  let currRow = new Array<number>(shortLen + 1);
  for (let j = 0; j <= shortLen; j += 1) {
    prevRow[j] = j;
  }

  for (let i = 1; i <= longLen; i += 1) {
    currRow[0] = i;
    const longChar = longStr[i - 1];
    for (let j = 1; j <= shortLen; j += 1) {
      const cost = longChar === shortStr[j - 1] ? 0 : 1;
      currRow[j] = Math.min(currRow[j - 1] + 1, prevRow[j] + 1, prevRow[j - 1] + cost);
    }
    const swap = prevRow;
    prevRow = currRow;
    currRow = swap;
  }

  const distance = prevRow[shortLen];
  const similarity = 1 - distance / Math.max(a.length, b.length);
  return Math.round(Math.max(0, Math.min(1, similarity)) * 100) / 100;
}

export function resolveSelectionOutcome(
  selection: ComparisonSnapshotInput['selection']
): AiComparisonSelectionOutcome {
  if (selection.kind === 'adopted') {
    switch (selection.modelId) {
      case 'cooking_method_9class':
        return 'adopted_cooking_method_9class';
      case 'universal_dining_23class':
        return 'adopted_universal_dining_23class';
      case 'personal_dual_dish':
        return 'adopted_personal_dual_dish';
      case 'gemini_flash_lite':
        return 'adopted_gemini_flash_lite';
    }
  }
  if (selection.kind === 'explicit_none') {
    return 'explicit_none';
  }
  return 'implicit_none';
}

export function evaluateMealNameOutcome(
  snapshot: ComparisonSnapshotInput,
  finalMealName: string
): MealNameDraftOutcome {
  const finalTrim = finalMealName.trim();
  const finalWasBlank = finalTrim.length === 0;
  const autoFilled = snapshot.draftTracking.mealNameAutoFilledValue?.trim() || null;

  if (snapshot.selection.kind !== 'adopted') {
    return {
      status: finalWasBlank ? 'blank_auto_named' : 'manual_only',
      autoFilledValue: null,
      finalValue: finalTrim,
      finalWasBlank,
      similarity: null,
    };
  }

  if (autoFilled) {
    if (finalTrim === autoFilled) {
      const rank = snapshot.draftTracking.selectedMealNameRank;
      return {
        status: rank !== null && rank > 1 ? 'kept_chip' : 'kept_top1',
        autoFilledValue: autoFilled,
        finalValue: finalTrim,
        finalWasBlank: false,
        similarity: 1,
      };
    }
    if (finalWasBlank) {
      return {
        status: 'deleted',
        autoFilledValue: autoFilled,
        finalValue: '',
        finalWasBlank: true,
        similarity: 0,
      };
    }
    return {
      status: 'edited',
      autoFilledValue: autoFilled,
      finalValue: finalTrim,
      finalWasBlank: false,
      similarity: computeNormalizedSimilarity(autoFilled, finalTrim),
    };
  }

  if (snapshot.draftTracking.mealNameSkippedManual) {
    return {
      status: 'skipped_manual_exists',
      autoFilledValue: null,
      finalValue: finalTrim,
      finalWasBlank,
      similarity: null,
    };
  }

  return {
    status: finalWasBlank ? 'blank_auto_named' : 'manual_only',
    autoFilledValue: null,
    finalValue: finalTrim,
    finalWasBlank,
    similarity: null,
  };
}

export function evaluateCuisineOutcome(
  snapshot: ComparisonSnapshotInput,
  finalCuisineType: CuisineTypeOption | ''
): CuisineDraftOutcome {
  const finalValue = finalCuisineType ? (finalCuisineType as CuisineTypeOption) : null;
  const autoFilled = snapshot.draftTracking.cuisineAutoFilledValue ?? null;

  if (snapshot.selection.kind !== 'adopted') {
    return {
      status: finalValue ? 'manual_only' : 'unset',
      autoFilledValue: null,
      finalValue,
    };
  }

  if (autoFilled) {
    if (finalValue === autoFilled) {
      return { status: 'kept_as_is', autoFilledValue: autoFilled, finalValue };
    }
    if (!finalValue) {
      return { status: 'deleted', autoFilledValue: autoFilled, finalValue: null };
    }
    return { status: 'edited', autoFilledValue: autoFilled, finalValue };
  }

  if (snapshot.draftTracking.cuisineSkippedManual) {
    return {
      status: 'skipped_manual_exists',
      autoFilledValue: null,
      finalValue,
    };
  }

  return {
    status: finalValue ? 'manual_only' : 'unset',
    autoFilledValue: null,
    finalValue,
  };
}

export function evaluateNoteDraftOutcome(
  snapshot: ComparisonSnapshotInput,
  finalNotes: string
): NoteDraftOutcome {
  const finalTrim = finalNotes.trim();
  const finalNotesLength = finalTrim.length;
  const autoFilledDraft = snapshot.draftTracking.noteDraftAutoFilledValue?.trim() || null;
  const adoptedModelId = snapshot.selection.kind === 'adopted' ? snapshot.selection.modelId : null;
  const adoptedSuggestedDraft = adoptedModelId
    ? snapshot.predictions[adoptedModelId]?.suggestions.noteDraft?.value.trim() || null
    : null;
  const fallbackSuggestedDraft =
    snapshot.predictions.personal_dual_dish.suggestions.noteDraft?.value.trim() ||
    snapshot.predictions.gemini_flash_lite?.suggestions.noteDraft?.value.trim() ||
    snapshot.predictions.cooking_method_9class.suggestions.noteDraft?.value.trim() ||
    snapshot.predictions.universal_dining_23class.suggestions.noteDraft?.value.trim() ||
    null;
  const wasRolledBack = snapshot.draftTracking.noteDraftRolledBackOnSwitch;
  const hasAdoptedNoteDraftContext =
    Boolean(adoptedModelId) &&
    Boolean(
      adoptedSuggestedDraft ||
      (autoFilledDraft && !wasRolledBack) ||
      snapshot.draftTracking.noteDraftSkippedManual ||
      snapshot.draftTracking.noteDraftManualAppended
    );

  if (snapshot.draftTracking.noteDraftManualAppended && autoFilledDraft) {
    if (finalTrim.length === 0) {
      return {
        status: 'deleted',
        wasAutoFilled: false,
        wasRolledBackOnSwitch: false,
        draftLength: autoFilledDraft.length,
        finalNotesLength: 0,
        similarity: 0,
      };
    }
    const status: NoteDraftOutcomeStatus = finalTrim.includes(autoFilledDraft)
      ? 'manual_appended_after_skip'
      : 'edited_modified';
    return {
      status,
      wasAutoFilled: false,
      wasRolledBackOnSwitch: false,
      draftLength: autoFilledDraft.length,
      finalNotesLength,
      similarity: computeNormalizedSimilarity(autoFilledDraft, finalTrim),
    };
  }

  if (hasAdoptedNoteDraftContext && snapshot.draftTracking.noteDraftSkippedManual) {
    return {
      status: 'skipped_manual_exists',
      wasAutoFilled: false,
      wasRolledBackOnSwitch: false,
      draftLength: adoptedSuggestedDraft?.length ?? fallbackSuggestedDraft?.length ?? null,
      finalNotesLength,
      similarity: null,
    };
  }

  if (hasAdoptedNoteDraftContext && autoFilledDraft) {
    if (finalTrim === autoFilledDraft) {
      return {
        status: 'kept_as_is',
        wasAutoFilled: true,
        wasRolledBackOnSwitch: false,
        draftLength: autoFilledDraft.length,
        finalNotesLength,
        similarity: 1,
      };
    }
    if (finalTrim.length === 0) {
      return {
        status: 'deleted',
        wasAutoFilled: true,
        wasRolledBackOnSwitch: false,
        draftLength: autoFilledDraft.length,
        finalNotesLength: 0,
        similarity: 0,
      };
    }
    const status: NoteDraftOutcomeStatus = finalTrim.includes(autoFilledDraft)
      ? 'edited_appended'
      : 'edited_modified';
    return {
      status,
      wasAutoFilled: true,
      wasRolledBackOnSwitch: false,
      draftLength: autoFilledDraft.length,
      finalNotesLength,
      similarity: computeNormalizedSimilarity(autoFilledDraft, finalTrim),
    };
  }

  if (wasRolledBack) {
    return {
      status: 'rolled_back_on_switch',
      wasAutoFilled: true,
      wasRolledBackOnSwitch: true,
      draftLength:
        autoFilledDraft?.length ??
        adoptedSuggestedDraft?.length ??
        fallbackSuggestedDraft?.length ??
        null,
      finalNotesLength,
      similarity: null,
    };
  }

  return {
    status: 'not_applicable',
    wasAutoFilled: false,
    wasRolledBackOnSwitch: false,
    draftLength: adoptedSuggestedDraft?.length ?? fallbackSuggestedDraft?.length ?? null,
    finalNotesLength,
    similarity: null,
  };
}

const MAX_LOG_ERROR_MESSAGE_LENGTH = 240;

function sanitizeComparisonErrorMessage(rawMessage: string | null | undefined): string | null {
  if (typeof rawMessage !== 'string') {
    return null;
  }
  const sanitized = sanitizeTextForLog(rawMessage).replace(/\s+/g, ' ').trim();
  if (!sanitized) {
    return null;
  }
  if (sanitized.length <= MAX_LOG_ERROR_MESSAGE_LENGTH) {
    return sanitized;
  }
  return `${sanitized.slice(0, MAX_LOG_ERROR_MESSAGE_LENGTH - 1)}…`;
}

function serializePredictionEntry(entry: ComparisonPredictionEntryLike): SerializedModelPrediction {
  const base: SerializedModelPrediction = {
    modelVersion: entry.modelVersion,
    status: entry.status,
    latencyMs: entry.latencyMs,
    topRawLabels: entry.topRawLabels ?? null,
    suggestedMealNames: entry.suggestions.mealNames.map(item => item.value),
    suggestedCuisineType: entry.suggestions.cuisineTypes[0]?.value ?? null,
    suggestedNoteDraft: entry.suggestions.noteDraft?.value ?? null,
  };
  if (entry.errorCode) {
    base.errorCode = entry.errorCode;
  }
  if (entry.modelId === GEMINI_COMPARISON_MODEL_ID) {
    const sanitizedErrorMessage = sanitizeComparisonErrorMessage(entry.errorMessage);
    if (sanitizedErrorMessage) {
      base.errorMessage = sanitizedErrorMessage;
    }
  }
  if (entry.modelId === 'personal_dual_dish') {
    base.derivedScene = entry.derivedScene;
  }
  return base;
}

function serializePredictions(
  predictions: ComparisonPredictionsMapInput
): SerializedPredictionsMap {
  const serialized = {} as Record<MediaPipeClassifierModelId, SerializedModelPrediction> & {
    gemini_flash_lite?: SerializedModelPrediction;
  };
  for (const modelId of MEDIAPIPE_CLASSIFIER_MODEL_IDS) {
    serialized[modelId] = serializePredictionEntry(predictions[modelId]);
  }
  if (predictions.gemini_flash_lite) {
    serialized.gemini_flash_lite = serializePredictionEntry(predictions.gemini_flash_lite);
  }
  return serialized;
}

/**
 * Builds a privacy-preserving, compact (~1-2 KB) comparison log record.
 * Deliberately excludes photo paths, location data, and raw free-form note text.
 */
export function buildAiComparisonLogRecord(
  input: BuildAiComparisonLogInput
): AiComparisonLogRecord {
  const { id, recordedAt, mealId, finalReview, snapshot } = input;
  const selectionOutcome = resolveSelectionOutcome(snapshot.selection);
  const adoptedModelId = snapshot.selection.kind === 'adopted' ? snapshot.selection.modelId : null;
  const selectedMealNameRank =
    snapshot.selection.kind === 'adopted' ? snapshot.selection.selectedMealNameRank : null;

  return {
    schemaVersion: AI_COMPARISON_LOG_SCHEMA_VERSION,
    id,
    recordedAt,
    mealId,
    captureSource: finalReview.source,
    recordOrigin: input.recordOrigin ?? 'capture_only',
    editedAfterCapture: input.editedAfterCapture ?? false,
    editedAt: input.editedAt ?? null,
    editCount: input.editCount ?? 0,
    initialSelectionOutcome: input.initialSelectionOutcome ?? null,
    predictions: serializePredictions(snapshot.predictions),
    selection: {
      outcome: selectionOutcome,
      adoptedModelId,
      selectedMealNameRank,
      selectionChangesCount: snapshot.selectionChangesCount,
      visitedModels: [...snapshot.visitedModels],
    },
    draftOutcomes: {
      mealName: evaluateMealNameOutcome(snapshot, finalReview.mealName),
      cuisine: evaluateCuisineOutcome(snapshot, finalReview.cuisineType),
      noteDraft: evaluateNoteDraftOutcome(snapshot, finalReview.notes),
    },
    finalMeta: {
      isHomemade: finalReview.isHomemade,
      hasNotes: finalReview.notes.trim().length > 0,
    },
  };
}
