import React from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import type { GeminiPresetModelId } from '../../../ai/mealInputAssist';
import type { AiComparisonLogSummary } from '../../../database/services/aiComparisonLogRepository';
import { Colors } from '../../../constants/Colors';
import type {
  AiAssistState,
  ComparisonLogActionState,
  GeminiActionState,
} from '../../../hooks/settings';
import { AiComparisonLogBlock } from './AiComparisonLogBlock';
import { CloudAiAssistBlock } from './CloudAiAssistBlock';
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
  onSaveGeminiApiKey: () => Promise<boolean>;
  onSelectGeminiModelPreset: (modelId: GeminiPresetModelId) => void;
  onSelectGeminiCustomModel: () => void;
  onChangeGeminiCustomModelInput: (value: string) => void;
  onSaveGeminiCustomModel: () => void;
  onClearGeminiApiKey: () => void;
}) {
  return (
    <SettingsSection title="AI入力補助">
      <View style={localStyles.aiStatusHeader}>
        <Text style={localStyles.settingTitle}>端末内AI（ローカル3モデル）</Text>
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
          <Text style={settingsStyles.runtimeStatusBadgeText} testID="ai-assist-status-badge">
            {formatAiAssistStateLabel(aiAssistState)}
          </Text>
        </View>
      </View>

      <Text style={settingsStyles.bodyText}>{buildAiAssistDescription(aiAssistState)}</Text>

      {aiAssistState === 'ready' ? (
        <View style={localStyles.settingRow}>
          <View style={localStyles.settingTextBlock}>
            <Text style={localStyles.settingTitle}>AI入力補助を使う</Text>
            <Text style={localStyles.settingHint}>
              撮影後は自動、詳細編集ではボタン操作で候補を比較します。
            </Text>
          </View>
          <Switch
            value={aiInputAssistEnabled}
            onValueChange={onToggleAiInputAssist}
            disabled={aiAssistSwitchDisabled}
            testID="ai-input-assist-toggle"
            accessibilityLabel="AI入力補助を使う"
          />
        </View>
      ) : aiAssistState === 'not_ready' && aiAssistDisabledReason ? (
        <View style={localStyles.unavailableBox}>
          <Text style={localStyles.settingHint}>{aiAssistDisabledReason}</Text>
        </View>
      ) : null}

      <CloudAiAssistBlock
        aiAssistState={aiAssistState}
        aiInputAssistEnabled={aiInputAssistEnabled}
        geminiEnabled={geminiEnabled}
        geminiHasApiKey={geminiHasApiKey}
        geminiMaskedApiKey={geminiMaskedApiKey}
        geminiModelId={geminiModelId}
        geminiConfigLoading={geminiConfigLoading}
        geminiActionState={geminiActionState}
        geminiApiKeyInput={geminiApiKeyInput}
        geminiCustomModelInput={geminiCustomModelInput}
        geminiCustomModelSelected={geminiCustomModelSelected}
        onChangeGeminiApiKeyInput={onChangeGeminiApiKeyInput}
        onToggleGeminiAssist={onToggleGeminiAssist}
        onSaveGeminiApiKey={onSaveGeminiApiKey}
        onSelectGeminiModelPreset={onSelectGeminiModelPreset}
        onSelectGeminiCustomModel={onSelectGeminiCustomModel}
        onChangeGeminiCustomModelInput={onChangeGeminiCustomModelInput}
        onSaveGeminiCustomModel={onSaveGeminiCustomModel}
        onClearGeminiApiKey={onClearGeminiApiKey}
      />

      <AiComparisonLogBlock
        comparisonLogSummary={comparisonLogSummary}
        comparisonLogSummaryLoading={comparisonLogSummaryLoading}
        comparisonLogActionState={comparisonLogActionState}
        onExportComparisonLogs={onExportComparisonLogs}
        onDeleteComparisonLogs={onDeleteComparisonLogs}
      />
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
    gap: 4,
  },
  settingTitle: {
    fontSize: 15,
    color: Colors.text,
    fontWeight: '600',
    flexShrink: 1,
  },
  settingHint: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.gray,
  },
  unavailableBox: {
    backgroundColor: Colors.background,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
