import React from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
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
import { AppSettingsService } from '../src/database/services/AppSettingsService';
import { aiComparisonLogRepository } from '../src/database/services/aiComparisonLogRepository';
import { geminiAssistConfigStore } from '../src/database/services/geminiAssistConfigStore';
import { getMediaPipeMultiModelAvailability } from '../src/ai/mealInputAssist/mediapipeStaticImageProvider';
import {
  checkAndApplyOtaUpdate,
  isUpdatesEnabled,
  getRuntimeVersion,
  getUpdateSummary,
} from '../src/utils/buildInfo';
import { installSettingsScreenDefaultMocks } from './helpers/settingsScreenTestHarness';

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

async function triggerLatestFocus() {
  await act(async () => {
    focusCallbacks[focusCallbacks.length - 1]?.();
    await Promise.resolve();
  });
}

describe('SettingsScreen (AI & Updates)', () => {
  beforeEach(() => {
    focusCallbacks.length = 0;
    jest.clearAllMocks();
    installSettingsScreenDefaultMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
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

    test('wraps long Runtime Version fingerprint without truncation or row overflow', async () => {
      const longFingerprint = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
      expect(longFingerprint).toHaveLength(40);
      (getRuntimeVersion as jest.Mock).mockReturnValue(longFingerprint);

      const { findByTestId, getByText } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const row = await findByTestId('app-info-runtime-version-row');
      const label = getByText('Runtime Version');
      const value = getByText(longFingerprint);

      expect(value.props.children).toBe(longFingerprint);
      expect(value.props.numberOfLines).toBeUndefined();

      expect(StyleSheet.flatten(row.props.style)).toMatchObject({
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: 12,
      });
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({
        flexShrink: 0,
        maxWidth: '45%',
        lineHeight: 20,
      });
      expect(StyleSheet.flatten(value.props.style)).toMatchObject({
        flex: 1,
        flexShrink: 1,
        minWidth: 0,
        textAlign: 'right',
        lineHeight: 20,
      });
    });

    test('hides Runtime Version row when getRuntimeVersion returns null', async () => {
      (getRuntimeVersion as jest.Mock).mockReturnValue(null);

      const { queryByTestId, queryByText, findByText } = render(<SettingsScreen />);
      await triggerLatestFocus();

      expect(await findByText('アプリ情報')).toBeTruthy();
      expect(queryByTestId('app-info-runtime-version-row')).toBeNull();
      expect(queryByText('Runtime Version')).toBeNull();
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
    test('shows loading summary initially before focus load completes', () => {
      const { getByTestId, queryByTestId } = render(<SettingsScreen />);

      expect(getByTestId('ai-comparison-log-summary').props.children).toBe('確認中...');
      expect(queryByTestId('ai-comparison-log-details')).toBeNull();
    });

    test('displays count and disables export/delete buttons when zero logs exist', async () => {
      (aiComparisonLogRepository.getSummary as jest.Mock).mockResolvedValue({
        count: 0,
        estimatedBytes: 0,
      });

      const { findByTestId, queryByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const summary = await findByTestId('ai-comparison-log-summary');
      expect(summary.props.children).toBe('0件（推定 0 B）');
      expect(queryByTestId('ai-comparison-log-details')).toBeNull();

      const toggle = await findByTestId('ai-comparison-log-toggle');
      expect(toggle.props.accessibilityRole).toBe('button');
      expect(toggle.props.accessibilityState).toEqual({ expanded: false });

      fireEvent.press(toggle);
      expect(toggle.props.accessibilityState).toEqual({ expanded: true });

      const exportButton = await findByTestId('export-ai-comparison-logs-button');
      const deleteButton = await findByTestId('delete-ai-comparison-logs-button');
      expect(StyleSheet.flatten(exportButton.props.style)?.flex).toBeUndefined();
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
      expect(summary.props.children).toBe('3件（推定 2.5 KB）');

      fireEvent.press(await findByTestId('ai-comparison-log-toggle'));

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
        '0件（推定 0 B）'
      );
    });
  });

  describe('Cloud AI (Gemini / Gemma) settings management', () => {
    test('keeps cloud toggle disabled when main AI assist is unavailable or off', async () => {
      (geminiAssistConfigStore.getStatus as jest.Mock).mockResolvedValue({
        enabled: true,
        hasApiKey: true,
        maskedApiKey: '••••••••1234',
        modelId: 'gemini-flash-lite-latest',
      });
      (getMediaPipeMultiModelAvailability as jest.Mock).mockResolvedValue({
        kind: 'unavailable',
        mode: 'mediapipe-static-image',
        code: 'runtime_unavailable',
        reason: 'MediaPipe unavailable',
      });

      const unavailableView = render(<SettingsScreen />);
      await triggerLatestFocus();

      expect((await unavailableView.findByTestId('gemini-status-badge')).props.children).toBe(
        '利用不可'
      );
      expect(unavailableView.getByTestId('gemini-assist-toggle').props.disabled).toBe(true);
      expect(
        unavailableView.getByText('端末内AIが利用可能なビルドで有効にできます。')
      ).toBeTruthy();

      (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(false);
      (getMediaPipeMultiModelAvailability as jest.Mock).mockResolvedValue({
        kind: 'ready',
        mode: 'mediapipe-static-image',
        readyModelIds: ['cooking_method_9class'],
      });

      const mainOffView = render(<SettingsScreen />);
      await triggerLatestFocus();

      expect((await mainOffView.findByTestId('gemini-status-badge')).props.children).toBe('停止中');
      expect(mainOffView.getByTestId('gemini-assist-toggle').props.disabled).toBe(true);
      expect(
        mainOffView.getByText('上の「AI入力補助を使う」をオンにすると利用できます。')
      ).toBeTruthy();
    });

    test('keeps cloud toggle disabled without API key, saves key, collapses input, toggles on, and clears key', async () => {
      (AppSettingsService.getAiInputAssistEnabled as jest.Mock).mockResolvedValue(true);
      (getMediaPipeMultiModelAvailability as jest.Mock).mockResolvedValue({
        kind: 'ready',
        mode: 'mediapipe-static-image',
        readyModelIds: ['cooking_method_9class', 'universal_dining_23class', 'personal_dual_dish'],
      });

      const { findByTestId, getByTestId, queryByTestId, getByText } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const statusText = await findByTestId('gemini-api-key-status');
      expect(statusText.props.children).toBe('API キー: 未登録');
      expect(getByText('1. API キー')).toBeTruthy();
      expect(getByText('2. 候補への追加')).toBeTruthy();
      expect(getByText('3. 使用モデル')).toBeTruthy();
      expect(
        getByText(
          'メインの「AI入力補助を使う」がオンのとき、ローカル3モデルに加えてクラウドAIの判定を4つ目の候補として並べます。オン時のみ EXIF（位置情報等）を除去した縮小写真を Google Gemini API へ送信し、メモや位置情報は送信しません。API キーとこの設定はバックアップ ZIP に含めません。'
        )
      ).toBeTruthy();

      const saveButton = getByTestId('save-gemini-api-key-button');
      expect(StyleSheet.flatten(saveButton.props.style)?.flex).toBeUndefined();

      const toggle = getByTestId('gemini-assist-toggle');
      expect(toggle.props.disabled).toBe(true);
      expect(toggle.props.value).toBe(false);
      expect(toggle.props.accessibilityLabel).toBe('クラウドAI（Gemini / Gemma）を候補に追加');
      expect(queryByTestId('clear-gemini-api-key-button')).toBeNull();

      fireEvent.changeText(getByTestId('gemini-api-key-input'), 'AIzaSySettingsKey1234');
      fireEvent.press(saveButton);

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
      expect(queryByTestId('gemini-api-key-input')).toBeNull();
      expect(getByTestId('edit-gemini-api-key-button')).toBeTruthy();
      expect(getByTestId('gemini-assist-toggle').props.disabled).toBe(false);

      fireEvent.press(getByTestId('edit-gemini-api-key-button'));
      expect(getByTestId('gemini-api-key-input')).toBeTruthy();
      fireEvent.press(getByTestId('cancel-gemini-api-key-button'));
      expect(queryByTestId('gemini-api-key-input')).toBeNull();

      fireEvent(getByTestId('gemini-assist-toggle'), 'valueChange', true);
      await waitFor(() => {
        expect(geminiAssistConfigStore.setEnabled).toHaveBeenCalledWith(true);
      });
      expect(getByTestId('gemini-assist-toggle').props.value).toBe(true);
      expect(getByTestId('gemini-status-badge').props.children).toBe('オン（Flash-Lite 最新）');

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

    test('hides API key form and disables cloud controls while Gemini config is loading', () => {
      const { getByTestId, queryByTestId } = render(<SettingsScreen />);

      expect(getByTestId('gemini-api-key-status').props.children).toBe(
        'Gemini 設定を確認しています...'
      );
      expect(queryByTestId('gemini-api-key-input')).toBeNull();
      expect(queryByTestId('save-gemini-api-key-button')).toBeNull();
      expect(getByTestId('gemini-model-selector-toggle').props.accessibilityState).toEqual({
        expanded: false,
        disabled: true,
      });
      expect(getByTestId('gemini-assist-toggle').props.disabled).toBe(true);
    });

    test('collapses model presets by default, expands selector, marks unsaved custom edits, and rolls back failed preset switch', async () => {
      const { findByTestId, getByTestId, queryByTestId } = render(<SettingsScreen />);
      await triggerLatestFocus();

      const summary = await findByTestId('gemini-selected-model-summary');
      expect(summary.props.children).toEqual([
        '選択中: ',
        'Flash-Lite 最新 (gemini-flash-lite-latest)',
      ]);
      expect(queryByTestId('gemini-model-options-list')).toBeNull();

      const selectorToggle = getByTestId('gemini-model-selector-toggle');
      expect(selectorToggle.props.accessibilityRole).toBe('button');
      expect(selectorToggle.props.accessibilityState).toEqual({ expanded: false, disabled: false });

      fireEvent.press(selectorToggle);
      expect(selectorToggle.props.accessibilityState).toEqual({ expanded: true, disabled: false });

      const defaultOption = getByTestId('gemini-model-option-gemini-flash-lite-latest');
      expect(defaultOption.props.accessibilityState).toEqual({ checked: true, disabled: false });
      expect(getByTestId('gemini-model-option-gemini-flash-latest')).toBeTruthy();
      expect(getByTestId('gemini-model-option-gemini-4-hydrogen')).toBeTruthy();
      expect(getByTestId('gemini-model-option-gemini-helium')).toBeTruthy();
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

      fireEvent.press(getByTestId('gemini-model-option-gemini-helium'));
      await waitFor(() => {
        expect(geminiAssistConfigStore.setModelId).toHaveBeenCalledWith('gemini-helium');
      });
      expect(getByTestId('gemini-selected-model-summary').props.children).toEqual([
        '選択中: ',
        'Gemini Helium (gemini-helium)',
      ]);

      fireEvent.press(getByTestId('gemini-model-option-gemma-4-31b-it'));
      await waitFor(() => {
        expect(geminiAssistConfigStore.setModelId).toHaveBeenCalledWith('gemma-4-31b-it');
      });

      fireEvent.press(getByTestId('gemini-model-option-custom'));
      fireEvent.changeText(getByTestId('gemini-custom-model-input'), 'gemini-2.5-flash');
      expect(getByTestId('gemini-custom-unsaved-badge')).toBeTruthy();
      const saveCustomButton = getByTestId('save-gemini-custom-model-button');
      expect(StyleSheet.flatten(saveCustomButton.props.style)?.flex).toBeUndefined();
      fireEvent.press(saveCustomButton);

      await waitFor(() => {
        expect(geminiAssistConfigStore.setModelId).toHaveBeenCalledWith('gemini-2.5-flash');
        expect(Alert.alert).toHaveBeenCalledWith(
          '保存完了',
          'Gemini モデル設定を端末内に保存しました。'
        );
      });
      expect(queryByTestId('gemini-custom-unsaved-badge')).toBeNull();
      expect(getByTestId('gemini-selected-model-summary').props.children).toEqual([
        '選択中: ',
        'gemini-2.5-flash (gemini-2.5-flash)',
      ]);

      (geminiAssistConfigStore.setModelId as jest.Mock).mockRejectedValueOnce(
        new Error('disk full')
      );
      fireEvent.press(getByTestId('gemini-model-option-gemini-flash-latest'));
      await waitFor(() => {
        expect(Alert.alert).toHaveBeenCalledWith('設定を更新できません', 'disk full');
      });
      expect(getByTestId('gemini-model-option-custom').props.accessibilityState).toEqual({
        checked: true,
        disabled: false,
      });
    });
  });
});
