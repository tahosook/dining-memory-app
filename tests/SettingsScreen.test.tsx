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
import {
  cleanupOrphanedDualMediaPipeModel,
  cleanupRetiredMediaPipeModels,
  deleteMediaPipeModel,
  getMediaPipeModelStatus,
  getMediaPipeModelStatusForModel,
  installMediaPipeModel,
  redownloadMediaPipeModel,
} from '../src/ai/mealInputAssist/modelInstaller';
import { MEDIAPIPE_MODEL_DISPLAY_NAME } from '../src/ai/mealInputAssist/modelConfig';
import {
  getMediaPipeMultiModelAvailability,
  getMediaPipeStaticImageAvailability,
} from '../src/ai/mealInputAssist/mediapipeStaticImageProvider';
import {
  createMediaPipeModelStatus,
  installSettingsScreenDefaultMocks,
} from './helpers/settingsScreenTestHarness';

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

jest.mock('../src/ai/mealInputAssist/mediapipeStaticImageProvider', () => ({
  getMediaPipeMultiModelAvailability: jest.fn(),
  getMediaPipeStaticImageAvailability: jest.fn(),
}));

jest.mock('../src/ai/mealInputAssist/modelInstaller', () => ({
  cleanupOrphanedDualMediaPipeModel: jest.fn(),
  cleanupRetiredMediaPipeModels: jest.fn(),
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

describe('SettingsScreen', () => {
  beforeEach(() => {
    focusCallbacks.length = 0;
    jest.clearAllMocks();
    consoleErrorSpy = installSettingsScreenDefaultMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('shows user-facing settings sections without legacy GGUF or single-model selector UI', async () => {
    const { getByText, queryByText, queryByTestId } = render(<SettingsScreen />);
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
        '既定のAI入力補助は端末内のみで動作し、写真を外部送信しません。設定で任意のクラウドAI（Gemini / Gemma）を有効にした場合のみ、EXIFを除去した縮小写真を Google Gemini API へ送信します。'
      )
    ).toBeTruthy();
    expect(getByText('端末内AI（ローカル3モデル）')).toBeTruthy();
    expect(queryByTestId('ai-assist-status-badge')?.props.children).toBe('未準備');
    expect(getByText('MediaPipe unavailable')).toBeTruthy();
    expect(queryByTestId('ai-input-assist-toggle')).toBeNull();
    expect(queryByTestId('meal-input-assist-model-download-button')).toBeNull();
    expect(queryByTestId('toggle-ai-details-button')).toBeNull();
    expect(queryByTestId('mediapipe-model-selection-section')).toBeNull();
    expect(queryByText('Local AI Runtime Status')).toBeNull();
    expect(queryByText('現在の機能範囲')).toBeNull();
    expect(queryByText('クラウドバックアップ')).toBeNull();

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

  test('enables the AI input assist switch when MediaPipe static-image runtime is ready', async () => {
    (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
    (getMediaPipeMultiModelAvailability as jest.Mock).mockResolvedValue({
      kind: 'ready',
      mode: 'mediapipe-static-image',
      readyModelIds: ['cooking_method_9class', 'universal_dining_23class', 'personal_dual_dish'],
    });

    const { getByTestId, findByTestId, queryByTestId } = render(<SettingsScreen />);
    await triggerLatestFocus();

    expect((await findByTestId('ai-assist-status-badge')).props.children).toBe('利用可能');
    expect(getByTestId('ai-input-assist-toggle').props.disabled).toBe(false);
    expect(getByTestId('ai-input-assist-toggle').props.accessibilityLabel).toBe('AI入力補助を使う');
    expect(queryByTestId('mediapipe-model-selection-section')).toBeNull();

    fireEvent(getByTestId('ai-input-assist-toggle'), 'valueChange', true);
    await waitFor(() => {
      expect(AppSettingsService.setAiInputAssistEnabled).toHaveBeenCalledWith(true);
    });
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

  test('runs explicit legacy model migration and orphaned dual-model cleanup during loadLocalAiRuntimeStatus', async () => {
    (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mockResolvedValue(true);
    (getMediaPipeMultiModelAvailability as jest.Mock).mockResolvedValue({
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
    expect(getMediaPipeModelStatusForModel).toHaveBeenCalledWith('personal_dual_dish');
    await waitFor(() => {
      expect(cleanupOrphanedDualMediaPipeModel).toHaveBeenCalledWith('personal_dual_dish');
    });
  });

  test('triggers retired model cleanup safely without logging errors on failure', async () => {
    (AppSettingsService.migrateLegacyMediaPipeModelSettings as jest.Mock).mockResolvedValue(false);
    (cleanupRetiredMediaPipeModels as jest.Mock).mockRejectedValueOnce(new Error('cleanup failed'));

    render(<SettingsScreen />);
    await triggerLatestFocus();

    await waitFor(() => {
      expect(cleanupRetiredMediaPipeModels).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(getMediaPipeMultiModelAvailability).toHaveBeenCalledTimes(1);
    });
    expect(getMediaPipeStaticImageAvailability).not.toHaveBeenCalled();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});
