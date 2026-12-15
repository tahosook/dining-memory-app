import { documentDirectory } from 'expo-file-system/legacy';
import {
  DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID,
  type MediaPipeClassifierModelId,
} from '../../domain/ai/mediapipeModelIds';

export { DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID };

export const MEDIAPIPE_MODEL_DISPLAY_NAME = 'MediaPipe Meal Classifier';

export interface MediaPipeClassifierModelFileMeta {
  fileName: string;
  assetPath: string;
  sha256: string;
  url: string;
}

export interface MediaPipeClassifierModelMeta {
  id: MediaPipeClassifierModelId;
  label: string;
  shortLabel: string;
  comparisonBadge: string;
  comparisonTitle: string;
  description: string;
  version: string;
  fileName: string;
  assetPath: string;
  sha256: string;
  url: string;
  available: boolean;
  isDual?: boolean;
  files?: {
    personal_main_dish: MediaPipeClassifierModelFileMeta;
    personal_side_dish: MediaPipeClassifierModelFileMeta;
  };
}

export const MEDIAPIPE_CLASSIFIER_MODELS: Record<
  MediaPipeClassifierModelId,
  MediaPipeClassifierModelMeta
> = {
  cooking_method_9class: {
    id: 'cooking_method_9class',
    label: '標準（調理法・9クラス）',
    shortLabel: '調理法',
    comparisonBadge: '調理法 (9)',
    comparisonTitle: '標準（調理法・9クラス）',
    description: 'カレー・麺類・魚料理・肉料理・揚げ物・煮物・炒め物など調理法で分類',
    version: 'mediapipe-model-v0.2.0',
    fileName: 'meal-input-assist.task',
    assetPath: 'mediapipe/meal-input-assist.task',
    sha256: '3b3916614aae9e8d6ea85358b4b26aba024c54902b9257ae28338c80eadaa601',
    url: 'https://github.com/tahosook/dining-memory-app/releases/download/mediapipe-model-v0.2.0/meal-input-assist.task',
    available: true,
  },
  universal_dining_23class: {
    id: 'universal_dining_23class',
    label: '汎用（定番料理・23クラス）',
    shortLabel: '定番料理',
    comparisonBadge: '定番料理 (23)',
    comparisonTitle: '汎用（定番料理・23クラス）',
    description:
      '焼き魚・生姜焼き・ハンバーグ・ラーメン・うどん・カレーなど日本の定番料理で分類（高精度Lite2版）',
    version: 'mediapipe-model-v0.2.0',
    fileName: 'universal_dining_23class.task',
    assetPath: 'mediapipe/universal_dining_23class.task',
    sha256: '37fb1f5a8580ef53cdcd813495c9fccee383145076ded003abed5373a0092df2',
    url: 'https://github.com/tahosook/dining-memory-app/releases/download/mediapipe-model-v0.2.0/universal_dining_23class.task',
    available: true,
  },
  personal_dual_dish: {
    id: 'personal_dual_dish',
    label: 'わたし専用（主菜＋副菜ペア）',
    shortLabel: '主菜・副菜',
    comparisonBadge: 'わたし専用',
    comparisonTitle: 'わたし専用（主菜＋副菜）',
    description:
      '主菜（16種）と副菜（14種）を高精度に分離推論し、シーン導出とメモ下書きまで自動生成',
    version: 'mediapipe-model-v0.2.0',
    fileName: 'personal_main_dish.task',
    assetPath: 'mediapipe/personal_main_dish.task',
    sha256: '2559d4cf62558ac7e736ea7c261382038eec5b0547bed7911c9b92ea4ee11bf9',
    url: 'https://github.com/tahosook/dining-memory-app/releases/download/mediapipe-model-v0.2.0/personal_main_dish.task',
    available: true,
    isDual: true,
    files: {
      personal_main_dish: {
        fileName: 'personal_main_dish.task',
        assetPath: 'mediapipe/personal_main_dish.task',
        sha256: '2559d4cf62558ac7e736ea7c261382038eec5b0547bed7911c9b92ea4ee11bf9',
        url: 'https://github.com/tahosook/dining-memory-app/releases/download/mediapipe-model-v0.2.0/personal_main_dish.task',
      },
      personal_side_dish: {
        fileName: 'personal_side_dish.task',
        assetPath: 'mediapipe/personal_side_dish.task',
        sha256: '703b45489b434634b48a5b2358f880876c4db791a90258e5781c977a8d34967b',
        url: 'https://github.com/tahosook/dining-memory-app/releases/download/mediapipe-model-v0.2.0/personal_side_dish.task',
      },
    },
  },
};

const defaultMediaPipeModel = MEDIAPIPE_CLASSIFIER_MODELS[DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID];

export const MEDIAPIPE_MODEL_CONFIG = {
  version: defaultMediaPipeModel.version,
  fileName: defaultMediaPipeModel.fileName,
  url: defaultMediaPipeModel.url,
  sha256: defaultMediaPipeModel.sha256,
} as const;

const LOCAL_MODEL_DIRECTORY = 'ai-models';

export function resolveMealInputAssistFilePath(fileName: string) {
  if (!documentDirectory) {
    return null;
  }

  return `${documentDirectory}${LOCAL_MODEL_DIRECTORY}/${fileName}`;
}

export function resolveMealInputAssistModelDirectoryPath() {
  if (!documentDirectory) {
    return null;
  }

  return `${documentDirectory}${LOCAL_MODEL_DIRECTORY}`;
}

export function resolveMediaPipeModelPaths(modelId?: MediaPipeClassifierModelId): string[] {
  const resolvedId = modelId ?? DEFAULT_MEDIAPIPE_CLASSIFIER_MODEL_ID;
  const meta = MEDIAPIPE_CLASSIFIER_MODELS[resolvedId];
  if (meta?.isDual && meta.files) {
    return [
      resolveMealInputAssistFilePath(meta.files.personal_main_dish.fileName),
      resolveMealInputAssistFilePath(meta.files.personal_side_dish.fileName),
    ].filter((p): p is string => Boolean(p));
  }
  const fileName = meta?.fileName ?? MEDIAPIPE_MODEL_CONFIG.fileName;
  const path = resolveMealInputAssistFilePath(fileName);
  return path ? [path] : [];
}

export function resolveMediaPipeModelPath(modelId?: MediaPipeClassifierModelId) {
  const paths = resolveMediaPipeModelPaths(modelId);
  return paths[0] ?? null;
}
