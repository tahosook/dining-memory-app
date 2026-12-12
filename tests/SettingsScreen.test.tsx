import React from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

// Pre-resolve React Native's lazy component getters at module load time so cold Jest Babel
// transforms (e.g., ScrollView/TextInput on CI --coverage) do not consume the first test's 5s timeout.
void [ActivityIndicator, Alert, ScrollView, Switch, Text, TextInput, TouchableOpacity, View];

const focusCallbacks: Array<() => void> = [];

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => {
    focusCallbacks.push(callback);
  },
}));

import SettingsScreen from '../src/screens/SettingsScreen/SettingsScreen';
import { MealService } from '../src/database/services/MealService';
import { AppSettingsService } from '../src/database/services/AppSettingsService';
import { BackupService } from '../src/database/services/BackupService';
import { aiComparisonLogRepository } from '../src/database/services/aiComparisonLogRepository';
import { geminiAssistConfigStore } from '../src/database/services/geminiAssistConfigStore';
import { getLocalAiRuntimeStatusSnapshot } from '../src/ai/runtime';
import {
  cleanupOrphanedDualMediaPipeModel,
  cleanupRetiredMediaPipeModels,
  deleteAllDownloadedLocalAiModels,
  deleteMealInputAssistModel,
  deleteMediaPipeModel,
  getMealInputAssistModelStatus,
  getMediaPipeModelStatus,
  getMediaPipeModelStatusForModel,
  installMealInputAssistModel,
  installMediaPipeModel,
  redownloadMealInputAssistModel,
  redownloadMediaPipeModel,
} from '../src/ai/mealInputAssist/modelInstaller';
import {
  MEDIAPIPE_CLASSIFIER_MODELS,
  MEDIAPIPE_MODEL_DISPLAY_NAME,
  resolveMediaPipeModelPath,
} from '../src/ai/mealInputAssist/modelConfig';
import { getMediaPipeStaticImageAvailability } from '../src/ai/mealInputAssist/mediapipeStaticImageProvider';
import { getMealInputAssistEnvironmentRevision } from '../src/ai/mealInputAssist/environment';
import {
  checkAndApplyOtaUpdate,
  isUpdatesEnabled,
  getRuntimeVersion,
  getUpdateSummary,
} from '../src/utils/buildInfo';

let consoleErrorSpy: jest.SpiedFunction<typeof console.error>;

jest.mock('../src/database/services/MealService', () => ({
  MealService: {
    getStatistics: jest.fn(),
    clearAllMeals: jest.fn(),
  },
}));

jest.mock('../src/database/services/AppSettingsService', () => ({
  AppSettingsService: {
    getAiInputAssistEnabled: jest.fn(),
    setAiInputAssistEnabled: jest.fn(),
    getMediaPipeClassifierModelId: jest.fn(),
    setMediaPipeClassifierModelId: jest.fn(),
    migrateLegacyMediaPipeModelSettings: jest.fn(),
  },
}));

jest.mock('../src/database/services/BackupService', () => ({
  BackupService: {
    exportBackup: jest.fn(),
    pickAndValidateBackup: jest.fn(),
    restoreVerifiedBackup: jest.fn(),
    cleanupStaging: jest.fn(),
  },
}));

jest.mock('../src/database/services/aiComparisonLogRepository', () => ({
  aiComparisonLogRepository: {
    getSummary: jest.fn(),
    exportLogsAsJsonl: jest.fn(),
    clearAllLogs: jest.fn(),
  },
}));

jest.mock('../src/database/services/geminiAssistConfigStore', () => ({
  geminiAssistConfigStore: {
    getStatus: jest.fn(),
    setEnabled: jest.fn(),
    setApiKey: jest.fn(),
    setModelId: jest.fn(),
    clearApiKey: jest.fn(),
  },
}));

jest.mock('../src/ai/runtime', () => ({
  getLocalAiRuntimeStatusSnapshot: jest.fn(),
}));

jest.mock('../src/ai/mealInputAssist/mediapipeStaticImageProvider', () => ({
  getMediaPipeStaticImageAvailability: jest.fn(),
}));

jest.mock('../src/ai/mealInputAssist/modelInstaller', () => ({
  cleanupOrphanedDualMediaPipeModel: jest.fn(),
  cleanupRetiredMediaPipeModels: jest.fn(),
  deleteAllDownloadedLocalAiModels: jest.fn(),
  getMealInputAssistModelStatus: jest.fn(),
  installMealInputAssistModel: jest.fn(),
  redownloadMealInputAssistModel: jest.fn(),
  deleteMealInputAssistModel: jest.fn(),
  getMediaPipeModelStatus: jest.fn(),
  getMediaPipeModelStatusForModel: jest.fn(),
  installMediaPipeModel: jest.fn(),
  redownloadMediaPipeModel: jest.fn(),
  deleteMediaPipeModel: jest.fn(),
}));

jest.mock('../src/utils/buildInfo', () => ({
  getAppVersion: jest.fn(() => '1.0.0'),
  getAndroidVersionCode: jest.fn(() => 1),
  getBuildDate: jest.fn(() => '2026-07-05 14:32'),
  getBuildEnvironment: jest.fn(() => 'preview'),
  getExpoSdkVersion: jest.fn(() => '56.0.0'),
  getGitCommitHash: jest.fn(() => 'a1b2c3d'),
  getIosBuildNumber: jest.fn(() => null),
  getRuntimeVersion: jest.fn(() => '1.0.0'),
  getUpdateSummary: jest.fn(() => 'Embedded (ビルド同梱)'),
  isUpdatesEnabled: jest.fn(() => false),
  checkAndApplyOtaUpdate: jest.fn(async () => ({ status: 'no_update' })),
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function triggerLatestFocus() {
  await act(async () => {
    focusCallbacks[focusCallbacks.length - 1]?.();
    await Promise.resolve();
  });
}

function createModelStatus(kind: 'not_installed' | 'ready' | 'error') {
  return {
    kind,
    version: kind === 'not_installed' ? null : 'qwen2.5-vl-3b-instruct-q4km-2026-04-20',
    downloadedAt: kind === 'ready' ? 1713590400000 : null,
    errorMessage:
      kind === 'error' ? 'meal input assist model のダウンロードに失敗しました。' : null,
    expectedPaths: [
      'file:///documents/ai-models/meal-input-assist.gguf',
      'file:///documents/ai-models/meal-input-assist.mmproj',
    ],
    files: {
      modelExists: kind === 'ready',
      projectorExists: kind === 'ready',
    },
  };
}

function createMediaPipeModelStatus(kind: 'not_installed' | 'ready' | 'error') {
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

function createRuntimeStatus(kind: 'ready' | 'unavailable') {
  return {
    mealInputAssist:
      kind === 'ready'
        ? {
            capability: 'meal-input-assist' as const,
            kind: 'ready' as const,
            mode: 'local-runtime-prototype' as const,
            reason: '端末内 AI 入力補助 runtime を利用できます。',
            expectedPaths: [
              'file:///documents/ai-models/meal-input-assist.gguf',
              'file:///documents/ai-models/meal-input-assist.mmproj',
            ],
          }
        : {
            capability: 'meal-input-assist' as const,
            kind: 'unavailable' as const,
            mode: 'local-runtime-prototype' as const,
            code: 'model_unavailable' as const,
            reason:
              'meal input assist projector が見つかりません: file:///documents/ai-models/meal-input-assist.mmproj',
            expectedPaths: [
              'file:///documents/ai-models/meal-input-assist.gguf',
              'file:///documents/ai-models/meal-input-assist.mmproj',
            ],
          },
  };
}

function createDownloadProgress() {
  return {
    phase: 'downloading' as const,
    completedFiles: 0,
    totalFiles: 2,
    overallProgress: 0.25,
    currentFileKey: 'model' as const,
    currentFileLabel: 'Model',
    currentFileFileName: 'meal-input-assist.gguf',
    currentFileSourceFileName: 'Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf',
    currentFileBytesWritten: 256,
    currentFileBytesExpected: 1024,
    currentFileProgress: 0.25,
  };
}

describe('SettingsScreen', () => {
  beforeEach(() => {
    focusCallbacks.length = 0;
    jest.clearAllMocks();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(jest.fn());
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
    (AppSettingsService.setAiInputAssistEnabled as jest.Mock).mockResolvedValue(undefined);
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'cooking_method_9class'
    );
    (AppSettingsService.setMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(undefined);
    (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mockResolvedValue(false);
    (getMealInputAssistModelStatus as jest.Mock).mockResolvedValue(
      createModelStatus('not_installed')
    );
    (getLocalAiRuntimeStatusSnapshot as jest.Mock).mockResolvedValue(
      createRuntimeStatus('unavailable')
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'runtime_unavailable',
      reason: 'MediaPipe unavailable',
    });
    (installMealInputAssistModel as jest.Mock).mockResolvedValue(undefined);
    (redownloadMealInputAssistModel as jest.Mock).mockResolvedValue(undefined);
    (deleteMealInputAssistModel as jest.Mock).mockResolvedValue(undefined);
    (deleteAllDownloadedLocalAiModels as jest.Mock).mockResolvedValue(undefined);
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
    (geminiAssistConfigStore.setModelId as jest.Mock).mockImplementation(
      async (modelId: string) => ({
        enabled: false,
        hasApiKey: false,
        maskedApiKey: null,
        modelId: modelId.trim(),
      })
    );
    (geminiAssistConfigStore.clearApiKey as jest.Mock).mockResolvedValue({
      enabled: false,
      hasApiKey: false,
      maskedApiKey: null,
      modelId: 'gemini-flash-lite-latest',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('shows user-facing settings sections without technical details by default', async () => {
    const { getByText, getByTestId, queryAllByText, queryByText, queryByTestId } = render(
      <SettingsScreen />
    );
    await triggerLatestFocus();

    expect(getByText('プライバシー')).toBeTruthy();
    expect(getByText('AI入力補助')).toBeTruthy();
    expect(getByText('データ管理')).toBeTruthy();
    expect(getByText('アプリ情報')).toBeTruthy();
    expect(
      getByText(
        '自動的な外部送信はしない設計です。Records 詳細などからユーザーが明示的に共有した場合のみ、外部アプリに渡ります。'
      )
    ).toBeTruthy();
    expect(
      getByText(
        '既定のAI入力補助は端末内のみで動作し写真を外部送信しません（モデルダウンロード時のみ通信）。設定で任意オプションの Gemini（Flash-Lite）を有効にした場合のみ、EXIFを除去した縮小写真を Gemini API へ送信します。'
      )
    ).toBeTruthy();
    expect(getByText('状態: 未準備')).toBeTruthy();
    expect(getByText('モデルをダウンロードすると利用できます。')).toBeTruthy();
    expect(getByTestId('meal-input-assist-model-download-button')).toBeTruthy();
    expect(queryByTestId('ai-input-assist-toggle')).toBeNull();
    expect(queryByText('Local AI Runtime Status')).toBeNull();
    expect(queryByText('現在の機能範囲')).toBeNull();
    expect(queryByText('クラウドバックアップ')).toBeNull();
    expect(queryByText('Qwen2.5-VL-3B-Instruct (meal input assist)')).toBeNull();
    expect(queryAllByText('file:///documents/ai-models/meal-input-assist.gguf')).toHaveLength(0);

    fireEvent.press(getByText('すべての食事記録を削除'));

    expect(Alert.alert).toHaveBeenCalledWith(
      'すべての食事記録を削除',
      '端末内の食事記録をすべて削除します。この操作は元に戻せません。',
      expect.arrayContaining([
        expect.objectContaining({ text: 'キャンセル', style: 'cancel' }),
        expect.objectContaining({ text: '削除する', style: 'destructive' }),
      ])
    );
  });

  test('shows error alert and sanitized log when clearAllMeals fails', async () => {
    (MealService.clearAllMeals as jest.Mock).mockRejectedValueOnce(
      new Error('sqlite delete failed at /Users/alice/DiningMemory.db')
    );

    const { getByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByText('すべての食事記録を削除'));

    const alertButtons = (Alert.alert as jest.Mock).mock.calls[0]?.[2] as
      Array<{ text?: string; onPress?: () => Promise<void> | void }> | undefined;
    const deleteButton = alertButtons?.find(button => button.text === '削除する');

    await act(async () => {
      await deleteButton?.onPress?.();
    });

    expect(MealService.clearAllMeals).toHaveBeenCalledWith({ cleanupPhotos: true });
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Failed to delete all meals:',
      expect.objectContaining({
        message: 'sqlite delete failed at [MASKED_PATH]/DiningMemory.db',
      })
    );
    expect(Alert.alert).toHaveBeenCalledWith(
      '削除に失敗しました',
      '食事記録の削除に失敗しました。もう一度お試しください。'
    );
  });

  test('shows model and runtime technical details only after opening details', async () => {
    const { getByText, getByTestId, queryAllByText, queryByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(queryByText('Local AI Runtime Status')).toBeNull();
    expect(queryByText('Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf')).toBeNull();
    expect(queryAllByText('file:///documents/ai-models/meal-input-assist.gguf')).toHaveLength(0);

    fireEvent.press(getByTestId('toggle-ai-details-button'));

    expect(getByTestId('ai-details')).toBeTruthy();
    expect(getByText('Local AI Runtime Status')).toBeTruthy();
    expect(getByText('Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf')).toBeTruthy();
    expect(getByText('mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf')).toBeTruthy();
    expect(
      queryAllByText('file:///documents/ai-models/meal-input-assist.gguf').length
    ).toBeGreaterThan(0);
    expect(
      getByText(
        'meal input assist projector が見つかりません: file:///documents/ai-models/meal-input-assist.mmproj'
      )
    ).toBeTruthy();
  });

  test('enables the AI input assist switch only when model and runtime are ready', async () => {
    (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
    (getMealInputAssistModelStatus as jest.Mock).mockResolvedValue(createModelStatus('ready'));
    (getLocalAiRuntimeStatusSnapshot as jest.Mock).mockResolvedValue(createRuntimeStatus('ready'));

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('状態: 利用可能')).toBeTruthy();
    expect(getByTestId('ai-input-assist-toggle').props.disabled).toBe(false);
    expect(getByTestId('meal-input-assist-model-redownload-button')).toBeTruthy();

    fireEvent(getByTestId('ai-input-assist-toggle'), 'valueChange', true);
    await waitFor(() => {
      expect(AppSettingsService.setAiInputAssistEnabled).toHaveBeenCalledWith(true);
    });
  });

  test('enables the AI input assist switch when MediaPipe static-image runtime is ready without GGUF model installed', async () => {
    (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
    (getMealInputAssistModelStatus as jest.Mock).mockResolvedValue(
      createModelStatus('not_installed')
    );
    (getLocalAiRuntimeStatusSnapshot as jest.Mock).mockResolvedValue(
      createRuntimeStatus('unavailable')
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      description: 'MediaPipe static-image meal input assist provider',
      provider: { suggest: jest.fn() },
    });

    const { getByTestId, findByText, queryByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('状態: 利用可能')).toBeTruthy();
    expect(getByTestId('ai-input-assist-toggle').props.disabled).toBe(false);
    expect(queryByTestId('meal-input-assist-model-redownload-button')).toBeNull();

    fireEvent(getByTestId('ai-input-assist-toggle'), 'valueChange', true);
    await waitFor(() => {
      expect(AppSettingsService.setAiInputAssistEnabled).toHaveBeenCalledWith(true);
    });
  });

  test('enables the AI input assist switch and offers redownload when MediaPipe is ready but GGUF model is in error state', async () => {
    (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
    (getMealInputAssistModelStatus as jest.Mock).mockResolvedValue(createModelStatus('error'));
    (getLocalAiRuntimeStatusSnapshot as jest.Mock).mockResolvedValue(
      createRuntimeStatus('unavailable')
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      description: 'MediaPipe static-image meal input assist provider',
      provider: { suggest: jest.fn() },
    });

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('状態: 利用可能')).toBeTruthy();
    expect(getByTestId('ai-input-assist-toggle').props.disabled).toBe(false);
    expect(getByTestId('meal-input-assist-model-redownload-button')).toBeTruthy();
    expect(getByTestId('delete-all-downloaded-ai-models-button')).toBeTruthy();

    fireEvent(getByTestId('ai-input-assist-toggle'), 'valueChange', true);
    await waitFor(() => {
      expect(AppSettingsService.setAiInputAssistEnabled).toHaveBeenCalledWith(true);
    });
  });

  test('shows downloading then ready when the model download succeeds', async () => {
    const deferred = createDeferred<void>();
    (installMealInputAssistModel as jest.Mock).mockImplementation(
      ({
        onProgress,
      }: { onProgress?: (progress: ReturnType<typeof createDownloadProgress>) => void } = {}) => {
        onProgress?.(createDownloadProgress());
        return deferred.promise;
      }
    );
    (getMealInputAssistModelStatus as jest.Mock)
      .mockResolvedValueOnce(createModelStatus('not_installed'))
      .mockResolvedValueOnce(createModelStatus('ready'));
    (getLocalAiRuntimeStatusSnapshot as jest.Mock)
      .mockResolvedValueOnce(createRuntimeStatus('unavailable'))
      .mockResolvedValueOnce(createRuntimeStatus('ready'));

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('meal-input-assist-model-download-button'));

    expect(await findByText('状態: ダウンロード中')).toBeTruthy();
    expect(await findByText('進捗の目安: 25%')).toBeTruthy();
    expect(await findByText('現在: Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf')).toBeTruthy();

    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });

    expect(await findByText('状態: 利用可能')).toBeTruthy();
    expect(
      await findByText('写真を外部送信せず、端末内で食事メモの下書きを作成できます。')
    ).toBeTruthy();
    expect(getByTestId('ai-input-assist-toggle')).toBeTruthy();
  });

  test('shows a redownload action for model error and keeps details collapsed by default', async () => {
    (getMealInputAssistModelStatus as jest.Mock).mockResolvedValue(createModelStatus('error'));

    const { findByText, getByTestId, queryByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('状態: エラー')).toBeTruthy();
    expect(
      await findByText('AI入力補助の準備に問題があります。再ダウンロードを試してください。')
    ).toBeTruthy();
    expect(getByTestId('meal-input-assist-model-redownload-button')).toBeTruthy();
    expect(queryByText('meal input assist model のダウンロードに失敗しました。')).toBeNull();

    fireEvent.press(getByTestId('toggle-ai-details-button'));

    expect(await findByText('meal input assist model のダウンロードに失敗しました。')).toBeTruthy();
  });

  test('shows redownload action on ready status and reloads after deleting downloaded model data', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      if (title === 'ダウンロード済みモデルを削除') {
        buttons?.[1]?.onPress?.();
      }
    });
    (getMealInputAssistModelStatus as jest.Mock)
      .mockResolvedValueOnce(createModelStatus('ready'))
      .mockResolvedValueOnce(createModelStatus('ready'))
      .mockResolvedValueOnce(createModelStatus('not_installed'));
    (getLocalAiRuntimeStatusSnapshot as jest.Mock)
      .mockResolvedValueOnce(createRuntimeStatus('ready'))
      .mockResolvedValueOnce(createRuntimeStatus('ready'))
      .mockResolvedValueOnce(createRuntimeStatus('unavailable'));

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('meal-input-assist-model-redownload-button'));
    await waitFor(() => {
      expect(redownloadMealInputAssistModel).toHaveBeenCalledTimes(1);
    });

    fireEvent.press(getByTestId('delete-all-downloaded-ai-models-button'));

    await waitFor(() => {
      expect(deleteAllDownloadedLocalAiModels).toHaveBeenCalledTimes(1);
    });
    expect(await findByText('状態: 未準備')).toBeTruthy();

    alertSpy.mockRestore();
  });

  test('renders backup export and import buttons in data management section', async () => {
    const { getByTestId, getByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(getByTestId('settings-export-backup-button')).toBeTruthy();
    expect(getByTestId('settings-import-backup-button')).toBeTruthy();
    expect(getByText('バックアップをエクスポート')).toBeTruthy();
    expect(getByText('バックアップから復元')).toBeTruthy();
  });

  test('calls BackupService.exportBackup and shows completion alert', async () => {
    const { getByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('settings-export-backup-button'));

    await waitFor(() => {
      expect(BackupService.exportBackup).toHaveBeenCalledTimes(1);
    });

    expect(Alert.alert).toHaveBeenCalledWith('エクスポート完了', expect.stringContaining('5件'));
  });

  test('shows error alert when BackupService.exportBackup fails', async () => {
    const errorMessage = 'Export failed simulated error';
    (BackupService.exportBackup as jest.Mock).mockRejectedValueOnce(new Error(errorMessage));

    const { getByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('settings-export-backup-button'));

    await waitFor(() => {
      expect(BackupService.exportBackup).toHaveBeenCalledTimes(1);
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to export backup:', expect.any(Error));
    expect(Alert.alert).toHaveBeenCalledWith('エクスポート失敗', errorMessage);
  });

  test('shows confirmation dialog on valid import and restores when user confirms', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      if (title === 'バックアップから復元') {
        const confirmButton = buttons?.find(b => b.text === '復元する');
        confirmButton?.onPress?.();
      }
    });

    (BackupService.pickAndValidateBackup as jest.Mock).mockResolvedValue({
      valid: true,
      manifest: {
        formatVersion: 1,
        appId: 'com.tahosook.diningmemory',
        appVersion: '1.0.0',
        schemaVersion: 2,
        exportedAt: '2026-09-19T10:00:00.000Z',
        mealCount: 5,
        photoCount: 4,
      },
      meals: [],
      appSettings: [],
      photoFileNames: [],
      stagingDirectory: 'file:///mock-cache/dm-import-123/',
    });

    const { getByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('settings-import-backup-button'));

    await waitFor(() => {
      expect(BackupService.pickAndValidateBackup).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(BackupService.restoreVerifiedBackup).toHaveBeenCalledTimes(1);
    });

    expect(alertSpy).toHaveBeenCalledWith('復元完了', expect.stringContaining('5件'));

    alertSpy.mockRestore();
  });

  test('cleans up staging when user cancels import confirmation alert', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      if (title === 'バックアップから復元') {
        const cancelButton = buttons?.find(b => b.text === 'キャンセル');
        cancelButton?.onPress?.();
      }
    });

    (BackupService.pickAndValidateBackup as jest.Mock).mockResolvedValue({
      valid: true,
      manifest: {
        formatVersion: 1,
        appId: 'com.tahosook.diningmemory',
        appVersion: '1.0.0',
        schemaVersion: 2,
        exportedAt: '2026-09-19T10:00:00.000Z',
        mealCount: 5,
        photoCount: 4,
      },
      meals: [],
      appSettings: [],
      photoFileNames: [],
      stagingDirectory: 'file:///mock-cache/dm-import-123/',
    });

    const { getByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('settings-import-backup-button'));

    await waitFor(() => {
      expect(BackupService.pickAndValidateBackup).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(BackupService.cleanupStaging).toHaveBeenCalledWith(
        'file:///mock-cache/dm-import-123/'
      );
    });

    expect(BackupService.restoreVerifiedBackup).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });

  test('renders MediaPipe DEV section when __DEV__ is true', async () => {
    (getMediaPipeModelStatus as jest.Mock).mockResolvedValue(
      createMediaPipeModelStatus('not_installed')
    );

    const { findByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByTestId('mediapipe-model-status-card')).toBeTruthy();
    expect(await findByText('MediaPipe Meal Classifier')).toBeTruthy();
    expect(await findByTestId('mediapipe-model-download-button')).toBeTruthy();
  });

  test('hides MediaPipe DEV section when __DEV__ is false', async () => {
    const originalDev = (global as unknown as { __DEV__: boolean }).__DEV__;
    (global as unknown as { __DEV__: boolean }).__DEV__ = false;

    try {
      const { queryByTestId, queryByText } = render(<SettingsScreen />);
      await triggerLatestFocus();

      expect(queryByTestId('mediapipe-model-status-card')).toBeNull();
      expect(queryByText('MediaPipe Meal Classifier')).toBeNull();
      expect(queryByTestId('mediapipe-model-download-button')).toBeNull();
    } finally {
      (global as unknown as { __DEV__: boolean }).__DEV__ = originalDev;
    }
  });

  test('installs MediaPipe model when download button is pressed', async () => {
    (getMediaPipeModelStatus as jest.Mock)
      .mockResolvedValueOnce(createMediaPipeModelStatus('not_installed'))
      .mockResolvedValueOnce(createMediaPipeModelStatus('ready'));

    const { findByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    const downloadButton = await findByTestId('mediapipe-model-download-button');
    fireEvent.press(downloadButton);

    await waitFor(() => {
      expect(installMediaPipeModel).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(getMediaPipeModelStatus).toHaveBeenCalledTimes(2);
    });
  });

  test('redownloads MediaPipe model when redownload button is pressed', async () => {
    (getMediaPipeModelStatus as jest.Mock).mockResolvedValue(createMediaPipeModelStatus('ready'));

    const { findByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    const redownloadButton = await findByTestId('mediapipe-model-redownload-button');
    fireEvent.press(redownloadButton);

    await waitFor(() => {
      expect(redownloadMediaPipeModel).toHaveBeenCalledTimes(1);
    });
  });

  test('deletes MediaPipe model when delete button is confirmed', async () => {
    (getMediaPipeModelStatus as jest.Mock).mockResolvedValue(createMediaPipeModelStatus('ready'));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      if (title?.includes(`${MEDIAPIPE_MODEL_DISPLAY_NAME} を削除`)) {
        const deleteButton = buttons?.find(b => b.text === '削除する');
        deleteButton?.onPress?.();
      }
    });

    const { findByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    const deleteButton = await findByTestId('mediapipe-model-delete-button');
    fireEvent.press(deleteButton);

    await waitFor(() => {
      expect(deleteMediaPipeModel).toHaveBeenCalledTimes(1);
    });

    alertSpy.mockRestore();
  });

  test('displays error message and download button when MediaPipe model status is error', async () => {
    (getMediaPipeModelStatus as jest.Mock).mockResolvedValue(createMediaPipeModelStatus('error'));

    const { findByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('MediaPipe model のダウンロードに失敗しました。')).toBeTruthy();
    expect(await findByText('エラー')).toBeTruthy();
    expect(await findByTestId('mediapipe-model-download-button')).toBeTruthy();
  });

  test('shows progress card during MediaPipe model download', async () => {
    const deferred = createDeferred<void>();
    (getMediaPipeModelStatus as jest.Mock).mockResolvedValue(
      createMediaPipeModelStatus('not_installed')
    );
    (installMediaPipeModel as jest.Mock).mockImplementation(async options => {
      options?.onProgress?.({
        phase: 'verifying',
        bytesWritten: 500,
        bytesExpected: 1000,
        progress: 0.5,
      });
      await deferred.promise;
    });

    const { findByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    const downloadButton = await findByTestId('mediapipe-model-download-button');
    fireEvent.press(downloadButton);

    expect(await findByTestId('mediapipe-download-progress')).toBeTruthy();
    expect(await findByText('SHA256 ハッシュを検証しています...')).toBeTruthy();

    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  test('reloads MediaPipe model status when delete-all-downloaded-ai-models is confirmed', async () => {
    (getMediaPipeModelStatus as jest.Mock)
      .mockResolvedValueOnce(createMediaPipeModelStatus('ready'))
      .mockResolvedValueOnce(createMediaPipeModelStatus('not_installed'));
    (getMealInputAssistModelStatus as jest.Mock).mockResolvedValue(createModelStatus('ready'));
    (getLocalAiRuntimeStatusSnapshot as jest.Mock).mockResolvedValue(createRuntimeStatus('ready'));

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      if (title === 'ダウンロード済みモデルを削除') {
        const confirmButton = buttons?.find(b => b.text === '削除する');
        confirmButton?.onPress?.();
      }
    });

    const { getByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    fireEvent.press(getByTestId('delete-all-downloaded-ai-models-button'));

    await waitFor(() => {
      expect(deleteAllDownloadedLocalAiModels).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(getMediaPipeModelStatus).toHaveBeenCalledTimes(2);
    });

    alertSpy.mockRestore();
  });

  test('renders 3 MediaPipe model options when MediaPipe runtime is ready', async () => {
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'cooking_method_9class'
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      description: 'MediaPipe static-image meal input assist provider',
      provider: { suggest: jest.fn() },
    });

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('分類モデル')).toBeTruthy();
    expect(getByTestId('mediapipe-model-selection-section')).toBeTruthy();

    const cookingOption = getByTestId('mediapipe-model-option-cooking_method_9class');
    const universal23Option = getByTestId('mediapipe-model-option-universal_dining_23class');
    const personalDualOption = getByTestId('mediapipe-model-option-personal_dual_dish');

    expect(cookingOption).toBeTruthy();
    expect(universal23Option).toBeTruthy();
    expect(personalDualOption).toBeTruthy();

    expect(cookingOption.props.accessibilityState).toEqual({ selected: true });
    expect(universal23Option.props.accessibilityState).toEqual({ selected: false });
    expect(personalDualOption.props.accessibilityState).toEqual({ selected: false });
  });

  test('switches to universal_dining_23class and personal_dual_dish models when tapped', async () => {
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'cooking_method_9class'
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      description: 'MediaPipe static-image meal input assist provider',
      provider: { suggest: jest.fn() },
    });

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('分類モデル')).toBeTruthy();
    const universal23Option = getByTestId('mediapipe-model-option-universal_dining_23class');

    fireEvent.press(universal23Option);

    await waitFor(() => {
      expect(AppSettingsService.setMediaPipeClassifierModelId).toHaveBeenCalledWith(
        'universal_dining_23class'
      );
    });

    const personalDualOption = getByTestId('mediapipe-model-option-personal_dual_dish');
    fireEvent.press(personalDualOption);

    await waitFor(() => {
      expect(AppSettingsService.setMediaPipeClassifierModelId).toHaveBeenCalledWith(
        'personal_dual_dish'
      );
    });
  });

  test('switches MediaPipe model, persists to AppSettingsService, and re-checks availability on tap', async () => {
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'cooking_method_9class'
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      description: 'MediaPipe static-image meal input assist provider',
      provider: { suggest: jest.fn() },
    });

    const initialRevision = getMealInputAssistEnvironmentRevision();
    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('分類モデル')).toBeTruthy();

    const universalOption = getByTestId('mediapipe-model-option-universal_dining_23class');
    fireEvent.press(universalOption);

    await waitFor(() => {
      expect(AppSettingsService.setMediaPipeClassifierModelId).toHaveBeenCalledWith(
        'universal_dining_23class'
      );
    });

    await waitFor(() => {
      expect(getMealInputAssistEnvironmentRevision()).toBeGreaterThan(initialRevision);
    });

    await waitFor(() => {
      expect(getMediaPipeStaticImageAvailability).toHaveBeenCalledWith('universal_dining_23class');
    });

    expect(
      getByTestId('mediapipe-model-option-universal_dining_23class').props.accessibilityState
    ).toEqual({
      selected: true,
    });
    expect(
      getByTestId('mediapipe-model-option-cooking_method_9class').props.accessibilityState
    ).toEqual({
      selected: false,
    });
  });

  test('does not render MediaPipe model selection section when MediaPipe runtime is unavailable', async () => {
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'runtime_unavailable',
      reason: 'MediaPipe unavailable',
    });

    const { queryByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(queryByTestId('mediapipe-model-selection-section')).toBeNull();
  });

  test('keeps previous model selection and shows alert when selected model is unavailable', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'cooking_method_9class'
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockImplementation(
      async (modelId?: string) => {
        if (modelId === 'universal_dining_23class') {
          return {
            kind: 'unavailable',
            mode: 'mediapipe-static-image',
            code: 'model_missing',
            reason: 'モデルファイルが見つかりません',
          };
        }
        return {
          kind: 'ready',
          mode: 'mediapipe-static-image',
          description: 'MediaPipe static-image meal input assist provider',
          provider: { suggest: jest.fn() },
        };
      }
    );

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('分類モデル')).toBeTruthy();

    const universalOption = getByTestId('mediapipe-model-option-universal_dining_23class');
    fireEvent.press(universalOption);

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        'モデルを切り替えられませんでした',
        'モデルファイルが見つかりません'
      );
    });

    expect(AppSettingsService.setMediaPipeClassifierModelId).not.toHaveBeenCalled();
    expect(
      getByTestId('mediapipe-model-option-cooking_method_9class').props.accessibilityState
    ).toEqual({
      selected: true,
    });
    expect(
      getByTestId('mediapipe-model-option-universal_dining_23class').props.accessibilityState
    ).toEqual({
      selected: false,
    });

    alertSpy.mockRestore();
  });

  test('rolls back model selection and shows alert when persisting model setting fails', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'cooking_method_9class'
    );
    (AppSettingsService.setMediaPipeClassifierModelId as jest.Mock).mockRejectedValueOnce(
      new Error('DB write failed')
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      description: 'MediaPipe static-image meal input assist provider',
      provider: { suggest: jest.fn() },
    });

    const { getByTestId, findByText } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('分類モデル')).toBeTruthy();

    const universalOption = getByTestId('mediapipe-model-option-universal_dining_23class');
    fireEvent.press(universalOption);

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        '設定を保存できませんでした',
        '分類モデルの設定を保存できませんでした。もう一度お試しください。'
      );
    });

    expect(
      getByTestId('mediapipe-model-option-cooking_method_9class').props.accessibilityState
    ).toEqual({
      selected: true,
    });
    expect(
      getByTestId('mediapipe-model-option-universal_dining_23class').props.accessibilityState
    ).toEqual({
      selected: false,
    });

    alertSpy.mockRestore();
  });

  test('allows recovery to default model when saved non-default model is unavailable on startup', async () => {
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'universal_dining_23class'
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockImplementation(
      async (modelId?: string) => {
        if (modelId === 'universal_dining_23class') {
          return {
            kind: 'unavailable',
            mode: 'mediapipe-static-image',
            code: 'model_missing',
            reason: 'モデルファイルが見つかりません',
          };
        }
        return {
          kind: 'ready',
          mode: 'mediapipe-static-image',
          description: 'MediaPipe static-image meal input assist provider',
          provider: { suggest: jest.fn() },
        };
      }
    );

    const { getByTestId, findByText, queryByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect(await findByText('分類モデル')).toBeTruthy();
    expect(getByTestId('mediapipe-model-recovery-notice')).toBeTruthy();
    expect(
      getByTestId('mediapipe-model-option-universal_dining_23class').props.accessibilityState
    ).toEqual({
      selected: true,
    });

    // Tap default 9-class model to recover
    const cookingOption = getByTestId('mediapipe-model-option-cooking_method_9class');
    fireEvent.press(cookingOption);

    await waitFor(() => {
      expect(AppSettingsService.setMediaPipeClassifierModelId).toHaveBeenCalledWith(
        'cooking_method_9class'
      );
    });

    expect(
      getByTestId('mediapipe-model-option-cooking_method_9class').props.accessibilityState
    ).toEqual({
      selected: true,
    });
    expect(
      getByTestId('mediapipe-model-option-universal_dining_23class').props.accessibilityState
    ).toEqual({
      selected: false,
    });
    expect(queryByTestId('mediapipe-model-recovery-notice')).toBeNull();
  });

  test('runs explicit legacy model migration and orphaned dual-model cleanup during loadLocalAiRuntimeStatus', async () => {
    (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mockResolvedValue(true);
    (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
      'personal_dual_dish'
    );
    (getMediaPipeStaticImageAvailability as jest.Mock).mockResolvedValue({
      kind: 'unavailable',
      mode: 'mediapipe-static-image',
      code: 'model_unavailable',
      reason: 'モデルファイルが見つかりません',
    });
    (getMediaPipeModelStatusForModel as jest.Mock).mockResolvedValue({
      kind: 'error',
      version: 'mediapipe-model-v0.2.0',
      downloadedAt: null,
      errorMessage: '主菜・副菜モデルの片方のみが端末に残っています。',
      expectedPath: 'file:///documents/ai-models/personal_main_dish.task',
      modelExists: false,
      isOrphanedPartialFiles: true,
    });

    const initialRevision = getMealInputAssistEnvironmentRevision();
    render(<SettingsScreen />);
    await triggerLatestFocus();

    await waitFor(() => {
      expect(AppSettingsService.migrateLegacyMediaPipeModelSettings).toHaveBeenCalledTimes(1);
    });
    expect(cleanupRetiredMediaPipeModels).toHaveBeenCalledTimes(1);
    expect(
      (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mock
        .invocationCallOrder[0]
    ).toBeLessThan((cleanupRetiredMediaPipeModels as jest.Mock).mock.invocationCallOrder[0]);
    expect(getMealInputAssistEnvironmentRevision()).toBeGreaterThan(initialRevision);
    expect(getMediaPipeModelStatusForModel).toHaveBeenCalledWith('personal_dual_dish');
    await waitFor(() => {
      expect(cleanupOrphanedDualMediaPipeModel).toHaveBeenCalledWith('personal_dual_dish');
    });
  });

  test('triggers retired model cleanup safely without invalidating environment when no migration occurs', async () => {
    (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mockResolvedValue(false);
    (cleanupRetiredMediaPipeModels as jest.Mock).mockRejectedValueOnce(new Error('cleanup failed'));

    const initialRevision = getMealInputAssistEnvironmentRevision();
    const { getByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    await waitFor(() => {
      expect(cleanupRetiredMediaPipeModels).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(getLocalAiRuntimeStatusSnapshot).toHaveBeenCalledTimes(1);
    });
    expect(getByTestId('toggle-ai-details-button')).toBeTruthy();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(getMealInputAssistEnvironmentRevision()).toBe(initialRevision);
  });

  test('invalidates environment when unavailable stored model falls back to default', async () => {
    const originalAvailable = MEDIAPIPE_CLASSIFIER_MODELS.universal_dining_23class.available;
    MEDIAPIPE_CLASSIFIER_MODELS.universal_dining_23class.available = false;

    try {
      (AppSettingsService.getMediaPipeClassifierModelId as jest.Mock).mockResolvedValue(
        'universal_dining_23class'
      );
      const initialRevision = getMealInputAssistEnvironmentRevision();

      render(<SettingsScreen />);
      await triggerLatestFocus();

      await waitFor(() => {
        expect(AppSettingsService.setMediaPipeClassifierModelId).toHaveBeenCalledWith(
          'cooking_method_9class'
        );
      });
      expect(getMealInputAssistEnvironmentRevision()).toBeGreaterThan(initialRevision);
      expect(cleanupOrphanedDualMediaPipeModel).not.toHaveBeenCalled();
    } finally {
      MEDIAPIPE_CLASSIFIER_MODELS.universal_dining_23class.available = originalAvailable;
    }
  });

  describe('EAS Update UI in SettingsScreen', () => {
    test('displays Runtime Version and Update summary in App Info section', async () => {
      (getRuntimeVersion as jest.Mock).mockReturnValue('1.0.0-ota-test');
      (getUpdateSummary as jest.Mock).mockReturnValue('OTA (a1b2c3d4)');
      (isUpdatesEnabled as jest.Mock).mockReturnValue(false);

      const { findByText, queryByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      expect(await findByText('アプリ情報')).toBeTruthy();
      expect(await findByText('Runtime Version')).toBeTruthy();
      expect(await findByText('1.0.0-ota-test')).toBeTruthy();
      expect(await findByText('Update')).toBeTruthy();
      expect(await findByText('OTA (a1b2c3d4)')).toBeTruthy();
      expect(queryByTestId('settings-check-update-button')).toBeNull();
    });

    test('renders manual check button and updates successfully when updates enabled', async () => {
      (getRuntimeVersion as jest.Mock).mockReturnValue('1.0.0');
      (getUpdateSummary as jest.Mock).mockReturnValue('Embedded (ビルド同梱)');
      (isUpdatesEnabled as jest.Mock).mockReturnValue(true);
      (checkAndApplyOtaUpdate as jest.Mock).mockResolvedValue({ status: 'applied' });

      const { getByTestId, findByText } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const button = getByTestId('settings-check-update-button');
      expect(button).toBeTruthy();
      expect(await findByText('アプリの更新を確認')).toBeTruthy();

      fireEvent.press(button);

      await waitFor(() => {
        expect(checkAndApplyOtaUpdate).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith('更新完了', '新しいアップデートを適用しました。');
      });
    });

    test('notifies user when app is already up to date', async () => {
      (isUpdatesEnabled as jest.Mock).mockReturnValue(true);
      (checkAndApplyOtaUpdate as jest.Mock).mockResolvedValue({ status: 'no_update' });

      const { getByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      fireEvent.press(getByTestId('settings-check-update-button'));

      await waitFor(() => {
        expect(checkAndApplyOtaUpdate).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith(
          '最新の状態です',
          '利用可能なアップデートはありません。'
        );
      });
    });

    test('handles check update error alert', async () => {
      (isUpdatesEnabled as jest.Mock).mockReturnValue(true);
      (checkAndApplyOtaUpdate as jest.Mock).mockResolvedValue({
        status: 'error',
        error: 'Network timeout',
      });

      const { getByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      fireEvent.press(getByTestId('settings-check-update-button'));

      await waitFor(() => {
        expect(checkAndApplyOtaUpdate).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith('更新確認エラー', 'Network timeout');
        expect(Alert.alert).not.toHaveBeenCalledWith('最新の状態です', expect.anything());
      });
    });
  });

  describe('AI comparison logs management', () => {
    test('displays count and disables export/delete buttons when zero logs exist', async () => {
      (aiComparisonLogRepository.getSummary as jest.Mock).mockResolvedValue({
        count: 0,
        estimatedBytes: 0,
      });

      const { findByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const summary = await findByTestId('ai-comparison-log-summary');
      expect(summary.props.children).toBe('蓄積件数: 0件（推定 0 B）');

      const exportButton = await findByTestId('export-ai-comparison-logs-button');
      const deleteButton = await findByTestId('delete-ai-comparison-logs-button');
      expect(exportButton.props.accessibilityState).toEqual({ disabled: true });
      expect(deleteButton.props.accessibilityState).toEqual({ disabled: true });
      fireEvent.press(exportButton);
      fireEvent.press(deleteButton);
      expect(aiComparisonLogRepository.exportLogsAsJsonl).not.toHaveBeenCalled();
      expect(aiComparisonLogRepository.clearAllLogs).not.toHaveBeenCalled();
    });

    test('exports AI comparison logs as JSONL and deletes logs after confirmation', async () => {
      (aiComparisonLogRepository.getSummary as jest.Mock).mockResolvedValue({
        count: 3,
        estimatedBytes: 2560,
      });

      const { findByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const summary = await findByTestId('ai-comparison-log-summary');
      expect(summary.props.children).toBe('蓄積件数: 3件（推定 2.5 KB）');

      const exportButton = await findByTestId('export-ai-comparison-logs-button');
      expect(exportButton.props.accessibilityState).toEqual({ disabled: false });

      fireEvent.press(exportButton);

      await waitFor(() => {
        expect(aiComparisonLogRepository.exportLogsAsJsonl).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith(
          'エクスポート完了',
          'AI比較ログ 3件（2.5 KB）を JSONL 形式で書き出しました。'
        );
      });

      (aiComparisonLogRepository.getSummary as jest.Mock).mockResolvedValue({
        count: 0,
        estimatedBytes: 0,
      });
      fireEvent.press(await findByTestId('delete-ai-comparison-logs-button'));

      await waitFor(() => {
        expect(Alert.alert).toHaveBeenCalledWith(
          'AI比較ログを削除',
          expect.stringContaining('食事記録や写真は削除されません'),
          expect.any(Array)
        );
      });

      const alertCalls = (Alert.alert as jest.Mock).mock.calls;
      const deletePrompt = alertCalls.find(call => call[0] === 'AI比較ログを削除');
      const deleteConfirmButton = (
        deletePrompt?.[2] as Array<{ text: string; onPress?: () => Promise<void> }>
      ).find(btn => btn.text === '削除する');

      await act(async () => {
        await deleteConfirmButton?.onPress?.();
      });

      await waitFor(() => {
        expect(aiComparisonLogRepository.clearAllLogs).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith('削除完了', 'AI比較ログを削除しました。');
      });
      expect((await findByTestId('ai-comparison-log-summary')).props.children).toBe(
        '蓄積件数: 0件（推定 0 B）'
      );
    });
  });

  describe('Gemini Flash-Lite settings management', () => {
    test('keeps Gemini toggle disabled without API key, saves key, toggles on, and clears key', async () => {
      const { findByTestId, getByTestId, queryByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const statusText = await findByTestId('gemini-api-key-status');
      expect(statusText.props.children).toBe('API キー: 未登録');

      const toggle = getByTestId('gemini-assist-toggle');
      expect(toggle.props.disabled).toBe(true);
      expect(toggle.props.value).toBe(false);
      expect(queryByTestId('clear-gemini-api-key-button')).toBeNull();

      fireEvent.changeText(getByTestId('gemini-api-key-input'), 'AIzaSySettingsKey1234');
      fireEvent.press(getByTestId('save-gemini-api-key-button'));

      await waitFor(() => {
        expect(geminiAssistConfigStore.setApiKey).toHaveBeenCalledWith('AIzaSySettingsKey1234');
        expect(Alert.alert).toHaveBeenCalledWith(
          '保存完了',
          'Gemini API キーを端末内に保存しました。'
        );
      });

      expect(getByTestId('gemini-api-key-status').props.children).toBe(
        'API キー: 登録済み（••••••••1234）'
      );
      expect(getByTestId('gemini-assist-toggle').props.disabled).toBe(false);

      fireEvent(getByTestId('gemini-assist-toggle'), 'valueChange', true);
      await waitFor(() => {
        expect(geminiAssistConfigStore.setEnabled).toHaveBeenCalledWith(true);
      });
      expect(getByTestId('gemini-assist-toggle').props.value).toBe(true);

      fireEvent.press(getByTestId('clear-gemini-api-key-button'));
      await waitFor(() => {
        expect(Alert.alert).toHaveBeenCalledWith(
          'Gemini API キーを削除',
          expect.stringContaining('食事記録やローカルモデルは削除されません'),
          expect.any(Array)
        );
      });

      const alertCalls = (Alert.alert as jest.Mock).mock.calls;
      const deletePrompt = alertCalls.find(call => call[0] === 'Gemini API キーを削除');
      const confirmBtn = (
        deletePrompt?.[2] as Array<{ text: string; onPress?: () => Promise<void> }>
      ).find(btn => btn.text === '削除する');

      await act(async () => {
        await confirmBtn?.onPress?.();
      });

      await waitFor(() => {
        expect(geminiAssistConfigStore.clearApiKey).toHaveBeenCalledTimes(1);
        expect(Alert.alert).toHaveBeenCalledWith('削除完了', 'Gemini API キーを削除しました。');
      });
      expect(getByTestId('gemini-api-key-status').props.children).toBe('API キー: 未登録');
      expect(getByTestId('gemini-assist-toggle').props.disabled).toBe(true);
    });

    test('renders all Gemini model presets and saves preset or custom direct model ID', async () => {
      const { findByTestId, getByTestId, queryByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const summary = await findByTestId('gemini-selected-model-summary');
      expect(summary.props.children).toEqual([
        '選択中: ',
        'Flash-Lite 最新 (gemini-flash-lite-latest)',
      ]);
      expect(getByTestId('gemini-model-option-gemini-flash-lite-latest')).toBeTruthy();
      expect(getByTestId('gemini-model-option-gemini-flash-latest')).toBeTruthy();
      expect(getByTestId('gemini-model-option-gemini-4-hydrogen')).toBeTruthy();
      expect(getByTestId('gemini-model-option-gemma-4-31b-it')).toBeTruthy();
      expect(getByTestId('gemini-model-option-custom')).toBeTruthy();
      expect(queryByTestId('gemini-custom-model-input')).toBeNull();

      fireEvent.press(getByTestId('gemini-model-option-gemini-4-hydrogen'));
      await waitFor(() => {
        expect(geminiAssistConfigStore.setModelId).toHaveBeenCalledWith('gemini-4-hydrogen');
      });
      expect(getByTestId('gemini-selected-model-summary').props.children).toEqual([
        '選択中: ',
        'Gemini 4 Hydrogen (gemini-4-hydrogen)',
      ]);

      fireEvent.press(getByTestId('gemini-model-option-gemma-4-31b-it'));
      await waitFor(() => {
        expect(geminiAssistConfigStore.setModelId).toHaveBeenCalledWith('gemma-4-31b-it');
      });

      fireEvent.press(getByTestId('gemini-model-option-custom'));
      fireEvent.changeText(getByTestId('gemini-custom-model-input'), 'gemini-2.5-flash');
      fireEvent.press(getByTestId('save-gemini-custom-model-button'));

      await waitFor(() => {
        expect(geminiAssistConfigStore.setModelId).toHaveBeenCalledWith('gemini-2.5-flash');
        expect(Alert.alert).toHaveBeenCalledWith(
          '保存完了',
          'Gemini モデル設定を端末内に保存しました。'
        );
      });
      expect(getByTestId('gemini-selected-model-summary').props.children).toEqual([
        '選択中: ',
        'gemini-2.5-flash (gemini-2.5-flash)',
      ]);
    });
  });
});
