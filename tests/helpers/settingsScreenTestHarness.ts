import { Alert } from 'react-native';
import { AppSettingsService } from '../../src/database/services/AppSettingsService';
import { BackupService } from '../../src/database/services/BackupService';
import { aiComparisonLogRepository } from '../../src/database/services/aiComparisonLogRepository';
import { geminiAssistConfigStore } from '../../src/database/services/geminiAssistConfigStore';
import { resolveMediaPipeModelPath } from '../../src/ai/mealInputAssist/modelConfig';
import {
  cleanupOrphanedDualMediaPipeModel,
  cleanupRetiredMediaPipeModels,
  deleteMediaPipeModel,
  getMediaPipeModelStatus,
  getMediaPipeModelStatusForModel,
  installMediaPipeModel,
  redownloadMediaPipeModel,
} from '../../src/ai/mealInputAssist/modelInstaller';
import {
  getMediaPipeMultiModelAvailability,
  getMediaPipeStaticImageAvailability,
} from '../../src/ai/mealInputAssist/mediapipeStaticImageProvider';

export function createMediaPipeModelStatus(kind: 'not_installed' | 'ready' | 'error') {
  return {
    kind,
    version: kind === 'not_installed' ? null : 'mediapipe-food-classifier-v1',
    downloadedAt: kind === 'ready' ? 1713590400000 : null,
    errorMessage: kind === 'error' ? 'MediaPipe model のダウンロードに失敗しました。' : null,
    expectedPath:
      resolveMediaPipeModelPath() ?? 'file:///documents/ai-models/meal-input-assist.task',
    modelExists: kind === 'ready',
  };
}

export function installSettingsScreenDefaultMocks() {
  const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(jest.fn());
  jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
  (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
  (AppSettingsService.setAiInputAssistEnabled as jest.Mock).mockResolvedValue(undefined);
  (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mockResolvedValue(false);
  (getMediaPipeMultiModelAvailability as jest.Mock).mockResolvedValue({
    kind: 'unavailable',
    mode: 'mediapipe-static-image',
    code: 'runtime_unavailable',
    reason: 'MediaPipe unavailable',
  });
  (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
    kind: 'unavailable',
    mode: 'mediapipe-static-image',
    code: 'runtime_unavailable',
    reason: 'MediaPipe unavailable',
  });
  (getMediaPipeModelStatus as jest.Mock).mockResolvedValue(
    createMediaPipeModelStatus('not_installed')
  );
  (getMediaPipeModelStatusForModel as jest.Mock).mockResolvedValue(
    createMediaPipeModelStatus('not_installed')
  );
  (cleanupOrphanedDualMediaPipeModel as jest.Mock).mockResolvedValue(null);
  (cleanupRetiredMediaPipeModels as jest.Mock).mockResolvedValue(undefined);
  (installMediaPipeModel as jest.Mock).mockResolvedValue(undefined);
  (redownloadMediaPipeModel as jest.Mock).mockResolvedValue(undefined);
  (deleteMediaPipeModel as jest.Mock).mockResolvedValue(undefined);
  (BackupService.exportBackup as jest.Mock).mockResolvedValue({
    zipFileName: 'backup.zip',
    mealCount: 5,
    photoCount: 4,
  });
  (BackupService.pickAndValidateBackup as jest.Mock).mockResolvedValue({
    valid: false,
    canceled: true,
  });
  (BackupService.restoreVerifiedBackup as jest.Mock).mockResolvedValue({
    restoredMealCount: 5,
    restoredPhotoCount: 4,
  });
  (BackupService.cleanupStaging as jest.Mock).mockResolvedValue(undefined);
  (aiComparisonLogRepository.getSummary as jest.Mock).mockResolvedValue({
    count: 0,
    estimatedBytes: 0,
  });
  (aiComparisonLogRepository.exportLogsAsJsonl as jest.Mock).mockResolvedValue({
    fileName: 'dining-memory-ai-comparison-20261210-120000.jsonl',
    fileUri: 'file:///mock-cache/dining-memory-ai-comparison-20261210-120000.jsonl',
    count: 3,
    byteSize: 2560,
  });
  (aiComparisonLogRepository.clearAllLogs as jest.Mock).mockResolvedValue(undefined);
  (geminiAssistConfigStore.getStatus as jest.Mock).mockResolvedValue({
    enabled: false,
    hasApiKey: false,
    maskedApiKey: null,
    modelId: 'gemini-flash-lite-latest',
  });
  (geminiAssistConfigStore.setEnabled as jest.Mock).mockImplementation(
    async (enabled: boolean) => ({
      enabled,
      hasApiKey: true,
      maskedApiKey: '••••••••1234',
      modelId: 'gemini-flash-lite-latest',
    })
  );
  (geminiAssistConfigStore.setApiKey as jest.Mock).mockResolvedValue({
    enabled: false,
    hasApiKey: true,
    maskedApiKey: '••••••••1234',
    modelId: 'gemini-flash-lite-latest',
  });
  (geminiAssistConfigStore.setModelId as jest.Mock).mockImplementation(async (modelId: string) => ({
    enabled: false,
    hasApiKey: false,
    maskedApiKey: null,
    modelId: modelId.trim(),
  }));
  (geminiAssistConfigStore.clearApiKey as jest.Mock).mockResolvedValue({
    enabled: false,
    hasApiKey: false,
    maskedApiKey: null,
    modelId: 'gemini-flash-lite-latest',
  });

  return consoleErrorSpy;
}
