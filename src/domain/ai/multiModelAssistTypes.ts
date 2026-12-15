import type { CuisineTypeOption } from '../../constants/MealOptions';
import type { ComparisonModelId } from './comparisonModelIds';
import type { MediaPipeClassifierModelId } from './mediapipeModelIds';

export type CaptureReviewSource = 'camera' | 'library';

export interface CaptureReviewState {
  source: CaptureReviewSource;
  photoUri: string;
  width: number;
  height: number;
  capturedAtMs: number;
  mealName: string;
  cuisineType: CuisineTypeOption | '';
  notes: string;
  locationName: string;
  isHomemade: boolean;
}

export type CaptureReviewEditableField = keyof Omit<
  CaptureReviewState,
  'source' | 'photoUri' | 'width' | 'height' | 'capturedAtMs'
>;

export interface MealInputAssistTextSuggestion<TValue extends string = string> {
  value: TValue;
  label: string;
  confidence?: number;
  source: string;
}

export type MealInputAssistCuisineSuggestion = MealInputAssistTextSuggestion<CuisineTypeOption>;

export interface MealInputAssistSuggestions {
  source: string;
  noteDraft: MealInputAssistTextSuggestion | null;
  mealNames: MealInputAssistTextSuggestion[];
  cuisineTypes: MealInputAssistCuisineSuggestion[];
}

export interface MultiModelRawLabelScore {
  label: string;
  score: number;
}

export type MultiModelTopRawLabels =
  | MultiModelRawLabelScore[]
  | {
      main: MultiModelRawLabelScore[];
      side: MultiModelRawLabelScore[];
    };

export type MultiModelSlotStatus = 'idle' | 'running' | 'success' | 'not_installed' | 'error';

export interface MultiModelPredictionEntry {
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

export type MultiModelPredictionsMap = Record<
  MediaPipeClassifierModelId,
  MultiModelPredictionEntry
> & {
  gemini_flash_lite?: MultiModelPredictionEntry;
};

export type MultiModelAssistAvailability =
  | { kind: 'enabled' }
  | {
      kind: 'disabled';
      reasonCode: 'missing_photo' | 'setting_disabled' | 'runtime_unavailable';
      reason: string;
    };

export type MultiModelSelectionState =
  | { kind: 'unselected' }
  | { kind: 'adopted'; modelId: ComparisonModelId; selectedMealNameRank: number | null }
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
  visitedModels: ComparisonModelId[];
  draftTracking: MultiModelDraftTracking;
}

export type MealInputAssistField = 'mealName' | 'cuisineType' | 'notes';

export interface AppliedMealInputAssistMetadata {
  aiSource: string;
  aiConfidence?: number;
  appliedFields: MealInputAssistField[];
}

export function mergeAppliedMetadata(
  current: AppliedMealInputAssistMetadata | null,
  field: MealInputAssistField,
  source: string,
  confidence?: number
): AppliedMealInputAssistMetadata {
  const appliedFields = current?.appliedFields.includes(field)
    ? current.appliedFields
    : [...(current?.appliedFields ?? []), field];

  const nextConfidence =
    typeof confidence === 'number'
      ? typeof current?.aiConfidence === 'number'
        ? Math.max(current.aiConfidence, confidence)
        : confidence
      : current?.aiConfidence;

  return {
    aiSource: source,
    aiConfidence: nextConfidence,
    appliedFields,
  };
}

/**
 * Returns true when a comparison prediction succeeded and holds at least one adoptable suggestion.
 */
export function hasAdoptableSuggestions(entry: MultiModelPredictionEntry): boolean {
  if (entry.status !== 'success') {
    return false;
  }
  return (
    entry.suggestions.mealNames.length > 0 ||
    entry.suggestions.cuisineTypes.length > 0 ||
    Boolean(entry.suggestions.noteDraft)
  );
}
