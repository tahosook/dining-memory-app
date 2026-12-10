import { NativeModules } from 'react-native';
import type { MealInputAssistProviderResult } from './types';

export interface MediaPipeStaticImageCategory {
  label: string;
  score?: number | null;
  index?: number | null;
  displayName?: string | null;
}

export interface MediaPipeStaticImageRawResult {
  photoUri: string;
  categories: Array<MediaPipeStaticImageCategory | null | undefined>;
  classifierName?: string | null;
  modelVersion?: string | null;
  timestamp?: number | Date | null;
}

export interface MediaPipeStaticImageClassifierStatus {
  kind: 'ready' | 'unavailable';
  reason?: string;
}

export interface MediaPipeStaticImageNormalizedMetadata {
  categoryCount: number;
  matchedCategoryCount: number;
  droppedCategoryCount: number;
  topCategoryLabel?: string;
  topCategoryScore?: number;
  classifierName?: string | null;
  modelVersion?: string | null;
}

export interface MediaPipeStaticImageNormalizedResult {
  providerResult: MealInputAssistProviderResult;
  metadata: MediaPipeStaticImageNormalizedMetadata;
}

export interface MediaPipeStaticImageClassifier {
  classifyStaticImage: (photoUri: string) => Promise<MediaPipeStaticImageRawResult>;
}

export interface MediaPipeBatchModelSuccess {
  status: 'success';
  latencyMs: number;
  result: MediaPipeStaticImageRawResult;
}

export interface MediaPipeBatchModelFailure {
  status: 'error';
  latencyMs: number;
  errorCode: string;
  errorMessage: string;
}

export type MediaPipeBatchModelOutcome = MediaPipeBatchModelSuccess | MediaPipeBatchModelFailure;

export interface MediaPipeBatchClassificationResponse {
  photoUri: string;
  totalLatencyMs: number;
  results: Record<string, MediaPipeBatchModelOutcome>;
}

export interface MediaPipePrewarmModelReady {
  kind: 'ready';
  resolvedModelId: string;
  latencyMs: number;
}

export interface MediaPipePrewarmModelUnavailable {
  kind: 'unavailable';
  errorCode: string;
  reason: string;
  latencyMs: number;
}

export type MediaPipePrewarmModelOutcome =
  MediaPipePrewarmModelReady | MediaPipePrewarmModelUnavailable;

export interface MediaPipePrewarmResponse {
  totalLatencyMs: number;
  statuses: Record<string, MediaPipePrewarmModelOutcome>;
}

export type MediaPipeMealInputAssistNativeModule = {
  getClassifierStatus?: () => Promise<MediaPipeStaticImageClassifierStatus>;
  getClassifierStatusForModel?: (modelId: string) => Promise<MediaPipeStaticImageClassifierStatus>;
  classifyStaticImage?: (photoUri: string) => Promise<MediaPipeStaticImageRawResult>;
  classifyStaticImageWithModel?: (
    photoUri: string,
    modelId: string
  ) => Promise<MediaPipeStaticImageRawResult>;
  classifyStaticImageWithModels?: (
    photoUri: string,
    modelIds: string[]
  ) => Promise<MediaPipeBatchClassificationResponse>;
  prewarmModels?: (modelIds: string[] | null) => Promise<MediaPipePrewarmResponse>;
  verifyFileSha256?: (filePathOrUri: string, expectedSha256: string) => Promise<boolean>;
  computeFileSha256?: (filePathOrUri: string) => Promise<string>;
};

export function getMediaPipeMealInputAssistNativeModule() {
  return NativeModules.MediaPipeMealInputAssist as MediaPipeMealInputAssistNativeModule | undefined;
}
