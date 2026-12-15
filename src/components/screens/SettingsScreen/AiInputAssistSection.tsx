import React from 'react';
import { StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { GeminiPresetModelId } from '../../../ai/mealInputAssist';
import type { AiComparisonLogSummary } from '../../../database/services/aiComparisonLogRepository';
import { Colors } from '../../../constants/Colors';
import {
  formatComparisonLogBytes,
  type AiAssistState,
  type ComparisonLogActionState,
  type GeminiActionState,
} from '../../../hooks/settings';
import { GeminiModelSelector } from './GeminiModelSelector';
import { SettingsSection } from './SettingsSection';
import { buildAiAssistDescription, formatAiAssistStateLabel } from './settingsFormatters';
import { settingsStyles } from './settingsStyles';

export function AiInputAssistSection({
  aiAssistState,
  aiInputAssistEnabled,
  aiAssistSwitchDisabled,
  aiAssistDisabledReason,
  onToggleAiInputAssist,
  comparisonLogSummary,
  comparisonLogSummaryLoading,
  comparisonLogActionState,
  onExportComparisonLogs,
  onDeleteComparisonLogs,
  geminiEnabled,
  geminiHasApiKey,
  geminiMaskedApiKey,
  geminiModelId,
  geminiConfigLoading,
  geminiActionState,
  geminiApiKeyInput,
  geminiCustomModelInput,
  geminiCustomModelSelected,
  onChangeGeminiApiKeyInput,
  onToggleGeminiAssist,
  onSaveGeminiApiKey,
  onSelectGeminiModelPreset,
  onSelectGeminiCustomModel,
  onChangeGeminiCustomModelInput,
  onSaveGeminiCustomModel,
  onClearGeminiApiKey,
}: {
  aiAssistState: AiAssistState;
  aiInputAssistEnabled: boolean;
  aiAssistSwitchDisabled: boolean;
  aiAssistDisabledReason: string | null;
  onToggleAiInputAssist: (nextValue: boolean) => void;
  comparisonLogSummary: AiComparisonLogSummary;
  comparisonLogSummaryLoading: boolean;
  comparisonLogActionState: ComparisonLogActionState;
  onExportComparisonLogs: () => void;
  onDeleteComparisonLogs: () => void;
  geminiEnabled: boolean;
  geminiHasApiKey: boolean;
  geminiMaskedApiKey: string | null;
  geminiModelId: string;
  geminiConfigLoading: boolean;
  geminiActionState: GeminiActionState;
  geminiApiKeyInput: string;
  geminiCustomModelInput: string;
  geminiCustomModelSelected: boolean;
  onChangeGeminiApiKeyInput: (value: string) => void;
  onToggleGeminiAssist: (nextValue: boolean) => void;
  onSaveGeminiApiKey: () => void;
  onSelectGeminiModelPreset: (modelId: GeminiPresetModelId) => void;
  onSelectGeminiCustomModel: () => void;
  onChangeGeminiCustomModelInput: (value: string) => void;
  onSaveGeminiCustomModel: () => void;
  onClearGeminiApiKey: () => void;
}) {
  const comparisonLogEmpty = comparisonLogSummary.count === 0;
  const comparisonLogBusy = comparisonLogActionState !== 'idle';
  const geminiBusy = geminiActionState !== 'idle';
  const canSaveGeminiKey = !geminiBusy && geminiApiKeyInput.trim().length > 0;

  return (
    <SettingsSection title="AI入力補助">
      <View style={localStyles.aiStatusHeader}>
        <Text style={localStyles.settingTitle}>
          状態: {formatAiAssistStateLabel(aiAssistState)}
        </Text>
        <View
          style={[
            settingsStyles.runtimeStatusBadge,
            aiAssistState === 'ready'
              ? settingsStyles.runtimeStatusBadgeReady
              : aiAssistState === 'checking'
                ? settingsStyles.runtimeStatusBadgeLoading
                : settingsStyles.runtimeStatusBadgeUnavailable,
          ]}
        >
          <Text style={settingsStyles.runtimeStatusBadgeText}>
            {formatAiAssistStateLabel(aiAssistState)}
          </Text>
        </View>
      </View>
      <Text style={settingsStyles.bodyText}>{buildAiAssistDescription(aiAssistState)}</Text>

      {aiAssistState === 'ready' ? (
        <View style={localStyles.settingRow}>
          <View style={localStyles.settingTextBlock}>
            <Text style={localStyles.settingTitle}>AI入力補助を使う</Text>
            <Text style={localStyles.settingDescription}>
              撮影後の確認画面で、端末内だけで3モデルの候補を比較します。
            </Text>
          </View>
          <Switch
            value={aiInputAssistEnabled}
            onValueChange={onToggleAiInputAssist}
            disabled={aiAssistSwitchDisabled}
            testID="ai-input-assist-toggle"
          />
        </View>
      ) : (
        <Text style={localStyles.settingHint}>{aiAssistDisabledReason}</Text>
      )}

      <View style={localStyles.geminiBlock} testID="gemini-assist-section">
        <Text style={localStyles.settingTitle}>クラウドAI候補（Gemini Flash-Lite・任意）</Text>
        <Text style={localStyles.settingDescription}>
          メインの「AI入力補助を使う」がオンのとき、ローカル3モデルに加えて Gemini (Flash-Lite)
          の判定を4つ目の候補として並べます。オン時のみ EXIF（位置情報等）を除去した縮小写真を
          Google Gemini API へ送信し、メモや位置情報・APIキーはバックアップZIPに含めません。
        </Text>
        <View style={localStyles.settingRow}>
          <View style={localStyles.settingTextBlock}>
            <Text style={localStyles.settingTitle}>Gemini（Flash-Lite）を候補に追加</Text>
            <Text style={localStyles.settingHint}>
              {geminiHasApiKey
                ? 'オン時のみ撮影・編集でクラウド候補を取得します。'
                : '先に API キーを保存するとオンにできます。'}
            </Text>
          </View>
          <Switch
            value={geminiEnabled}
            onValueChange={onToggleGeminiAssist}
            disabled={!geminiHasApiKey || geminiConfigLoading || geminiBusy}
            testID="gemini-assist-toggle"
            accessibilityLabel="Gemini（Flash-Lite）を候補に追加"
          />
        </View>
        <Text style={settingsStyles.metaText} testID="gemini-api-key-status">
          {geminiConfigLoading
            ? 'Gemini 設定を確認しています...'
            : geminiHasApiKey
              ? `API キー: 登録済み（${geminiMaskedApiKey ?? '••••••••'}）`
              : 'API キー: 未登録'}
        </Text>
        <TextInput
          style={localStyles.apiKeyInput}
          value={geminiApiKeyInput}
          onChangeText={onChangeGeminiApiKeyInput}
          placeholder="Gemini API キーを入力 (AIza...)"
          placeholderTextColor={Colors.gray}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!geminiBusy}
          testID="gemini-api-key-input"
          accessibilityLabel="Gemini API キー"
        />
        <TouchableOpacity
          style={[
            settingsStyles.actionButton,
            !canSaveGeminiKey ? settingsStyles.actionButtonDisabled : null,
          ]}
          onPress={onSaveGeminiApiKey}
          disabled={!canSaveGeminiKey}
          testID="save-gemini-api-key-button"
          accessibilityRole="button"
          accessibilityLabel={geminiHasApiKey ? 'API キーを更新' : 'API キーを保存'}
          accessibilityState={{ disabled: !canSaveGeminiKey }}
        >
          <Text style={settingsStyles.actionButtonText}>
            {geminiActionState === 'saving'
              ? '保存中...'
              : geminiHasApiKey
                ? 'API キーを更新'
                : 'API キーを保存'}
          </Text>
        </TouchableOpacity>
        {geminiHasApiKey ? (
          <TouchableOpacity
            style={[
              settingsStyles.dangerOutlineButton,
              geminiBusy ? settingsStyles.actionButtonDisabled : null,
            ]}
            onPress={onClearGeminiApiKey}
            disabled={geminiBusy}
            testID="clear-gemini-api-key-button"
            accessibilityRole="button"
            accessibilityLabel="API キーを削除"
            accessibilityState={{ disabled: geminiBusy }}
          >
            <Text style={settingsStyles.dangerOutlineButtonText}>
              {geminiActionState === 'deleting' ? '削除中...' : 'API キーを削除'}
            </Text>
          </TouchableOpacity>
        ) : null}
        <GeminiModelSelector
          selectedModelId={geminiModelId}
          customModelSelected={geminiCustomModelSelected}
          customModelInput={geminiCustomModelInput}
          disabled={geminiConfigLoading || geminiBusy}
          saving={geminiActionState === 'saving'}
          onSelectPreset={onSelectGeminiModelPreset}
          onSelectCustom={onSelectGeminiCustomModel}
          onChangeCustomInput={onChangeGeminiCustomModelInput}
          onSaveCustomModel={onSaveGeminiCustomModel}
        />
      </View>

      <View style={localStyles.comparisonLogBlock} testID="ai-comparison-log-section">
        <Text style={localStyles.settingTitle}>AIモデル比較ログ（テキストのみ）</Text>
        <Text style={localStyles.settingDescription}>
          撮影後に自動実行した3モデルの比較結果と採用傾向を、写真や位置情報を含まないテキスト形式（JSONL）で書き出して分析できます。
        </Text>
        <Text style={settingsStyles.metaText} testID="ai-comparison-log-summary">
          {comparisonLogSummaryLoading
            ? '比較ログの件数を確認しています...'
            : `蓄積件数: ${comparisonLogSummary.count}件（推定 ${formatComparisonLogBytes(comparisonLogSummary.estimatedBytes)}）`}
        </Text>
        <TouchableOpacity
          style={[
            settingsStyles.actionButton,
            comparisonLogEmpty || comparisonLogBusy ? settingsStyles.actionButtonDisabled : null,
          ]}
          onPress={onExportComparisonLogs}
          disabled={comparisonLogEmpty || comparisonLogBusy}
          testID="export-ai-comparison-logs-button"
          accessibilityRole="button"
          accessibilityLabel="AI比較ログを書き出す（JSONL）"
          accessibilityState={{ disabled: comparisonLogEmpty || comparisonLogBusy }}
        >
          <Text style={settingsStyles.actionButtonText}>
            {comparisonLogActionState === 'exporting'
              ? '書き出し中...'
              : 'AI比較ログを書き出す（JSONL）'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            settingsStyles.dangerOutlineButton,
            comparisonLogEmpty || comparisonLogBusy ? settingsStyles.actionButtonDisabled : null,
          ]}
          onPress={onDeleteComparisonLogs}
          disabled={comparisonLogEmpty || comparisonLogBusy}
          testID="delete-ai-comparison-logs-button"
          accessibilityRole="button"
          accessibilityLabel="AI比較ログを削除"
          accessibilityState={{ disabled: comparisonLogEmpty || comparisonLogBusy }}
        >
          <Text style={settingsStyles.dangerOutlineButtonText}>
            {comparisonLogActionState === 'deleting' ? '削除中...' : 'AI比較ログを削除'}
          </Text>
        </TouchableOpacity>
      </View>
    </SettingsSection>
  );
}

const localStyles = StyleSheet.create({
  aiStatusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  settingTextBlock: {
    flex: 1,
    gap: 6,
  },
  settingTitle: {
    fontSize: 15,
    color: Colors.text,
    fontWeight: '600',
  },
  settingDescription: {
    fontSize: 14,
    lineHeight: 20,
    color: Colors.text,
  },
  settingHint: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.gray,
  },
  comparisonLogBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e2e2e2',
    paddingTop: 12,
    marginTop: 4,
    gap: 8,
  },
  geminiBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e2e2e2',
    paddingTop: 12,
    marginTop: 4,
    gap: 8,
  },
  apiKeyInput: {
    borderWidth: 1,
    borderColor: '#d0d0d0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.text,
    backgroundColor: Colors.white,
  },
});
