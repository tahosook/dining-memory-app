import type { CuisineTypeOption } from '../../constants/MealOptions';
import type {
  LegacyMediaPipeClassifierModelId,
  LocalAiModelStatusKind,
  MediaPipeClassifierModelId,
} from '../../domain/ai/mediapipeModelIds';

export type MealInputAssistPrewarmStatus = 'idle' | 'running' | 'success' | 'error';

export type MealInputAssistField = 'mealName' | 'cuisineType' | 'notes';

export interface MealInputAssistRequest {
  photoUri: string;
  mealName?: string;
  cuisineType?: CuisineTypeOption | '';
  notes?: string;
  locationName?: string;
  isHomemade?: boolean;
}

export interface MealInputAssistTextProviderCandidate {
  value: string;
  confidence?: number | null;
}

export interface MealInputAssistProviderResult {
  source: string;
  noteDraft?: string | MealInputAssistTextProviderCandidate | null;
  mealNames?: Array<string | MealInputAssistTextProviderCandidate | null | undefined>;
  cuisineTypes?: Array<string | MealInputAssistTextProviderCandidate | null | undefined>;
}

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

export interface AppliedMealInputAssistMetadata {
  aiSource: string;
  aiConfidence?: number;
  appliedFields: MealInputAssistField[];
}

export interface MealInputAssistProvider {
  suggest: (request: MealInputAssistRequest) => Promise<MealInputAssistProviderResult>;
}

export type MediaPipeModelStatusKind = LocalAiModelStatusKind;

export interface MediaPipeModelStatus {
  kind: MediaPipeModelStatusKind;
  version: string | null;
  downloadedAt: number | null;
  errorMessage: string | null;
  expectedPath: string | null;
  expectedPaths?: string[];
  modelExists: boolean;
  isOrphanedPartialFiles?: boolean;
}

export interface MediaPipeModelDownloadProgress {
  phase: 'preparing' | 'downloading' | 'verifying' | 'installing';
  bytesWritten: number;
  bytesExpected: number | null;
  progress: number | null;
}

export interface MediaPipeModelInstallerOptions {
  onProgress?: (progress: MediaPipeModelDownloadProgress) => void;
  url?: string;
  expectedSha256?: string;
  version?: string;
}

export type { MediaPipeClassifierModelId, LegacyMediaPipeClassifierModelId };

export type MealInputAssistProviderMode = 'mediapipe-static-image' | 'override';

export type MealInputAssistRuntimeUnavailableCode =
  'runtime_unavailable' | 'model_unavailable' | 'unsupported_architecture';

export type MealInputAssistRuntimeAvailability =
  | {
      kind: 'ready';
      mode: MealInputAssistProviderMode;
      description: string;
      provider: MealInputAssistProvider;
    }
  | {
      kind: 'unavailable';
      mode: 'mediapipe-static-image';
      code: MealInputAssistRuntimeUnavailableCode;
      reason: string;
    };

export const EMPTY_MEAL_INPUT_ASSIST_SUGGESTIONS: MealInputAssistSuggestions = {
  source: '',
  noteDraft: null,
  mealNames: [],
  cuisineTypes: [],
};
