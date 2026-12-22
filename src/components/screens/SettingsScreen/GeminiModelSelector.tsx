import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  formatGeminiModelShortName,
  GEMINI_MODEL_PRESETS,
  type GeminiPresetModelId,
} from '../../../ai/mealInputAssist';
import { Colors } from '../../../constants/Colors';
import { settingsStyles } from './settingsStyles';

/**
 * Renders the collapsible Gemini/Gemma model preset selector and custom model ID input inside SettingsScreen.
 */
export function GeminiModelSelector({
  selectedModelId,
  customModelSelected,
  customModelInput,
  disabled,
  saving,
  onSelectPreset,
  onSelectCustom,
  onChangeCustomInput,
  onSaveCustomModel,
}: {
  selectedModelId: string;
  customModelSelected: boolean;
  customModelInput: string;
  disabled: boolean;
  saving: boolean;
  onSelectPreset: (modelId: GeminiPresetModelId) => void;
  onSelectCustom: () => void;
  onChangeCustomInput: (value: string) => void;
  onSaveCustomModel: () => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const canSaveCustom = !disabled && customModelInput.trim().length > 0;
  const activeSummary = `${formatGeminiModelShortName(selectedModelId)} (${selectedModelId})`;
  const hasUnsavedCustomChange = customModelSelected && customModelInput.trim() !== selectedModelId;

  return (
    <View style={localStyles.block} testID="gemini-model-selection-section">
      <Text style={localStyles.stepLabel}>3. 使用モデル</Text>

      <TouchableOpacity
        style={[localStyles.summaryCard, disabled ? localStyles.optionCardDisabled : null]}
        onPress={() => setIsExpanded(current => !current)}
        disabled={disabled}
        testID="gemini-model-selector-toggle"
        accessibilityRole="button"
        accessibilityLabel={`使用モデル ${activeSummary}`}
        accessibilityState={{ expanded: isExpanded, disabled }}
      >
        <View style={localStyles.summaryTextBlock}>
          <Text style={localStyles.summaryModelName} testID="gemini-selected-model-summary">
            選択中: {activeSummary}
          </Text>
          {hasUnsavedCustomChange ? (
            <Text style={localStyles.unsavedHint}>カスタム入力に未保存の変更があります</Text>
          ) : null}
        </View>
        <Text style={localStyles.summaryAction}>{isExpanded ? '閉じる ▴' : '変更 ▾'}</Text>
      </TouchableOpacity>

      {isExpanded ? (
        <View style={localStyles.expandedList} testID="gemini-model-options-list">
          {GEMINI_MODEL_PRESETS.map(preset => {
            const isSelected = !customModelSelected && selectedModelId === preset.id;
            return (
              <TouchableOpacity
                key={preset.id}
                style={[
                  localStyles.optionCard,
                  isSelected ? localStyles.optionCardSelected : null,
                  disabled ? localStyles.optionCardDisabled : null,
                ]}
                onPress={() => onSelectPreset(preset.id)}
                disabled={disabled}
                testID={`gemini-model-option-${preset.id}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled }}
              >
                <View style={localStyles.optionHeader}>
                  <Text
                    style={[
                      localStyles.optionLabel,
                      isSelected ? localStyles.optionLabelSelected : null,
                    ]}
                  >
                    {preset.label}
                  </Text>
                  <View
                    style={[
                      localStyles.radioIndicator,
                      isSelected ? localStyles.radioIndicatorSelected : null,
                    ]}
                  >
                    {isSelected ? <View style={localStyles.radioIndicatorInner} /> : null}
                  </View>
                </View>
                <Text style={localStyles.optionDescription}>
                  {preset.description}（{preset.id}）
                </Text>
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            style={[
              localStyles.optionCard,
              customModelSelected ? localStyles.optionCardSelected : null,
              disabled ? localStyles.optionCardDisabled : null,
            ]}
            onPress={onSelectCustom}
            disabled={disabled}
            testID="gemini-model-option-custom"
            accessibilityRole="radio"
            accessibilityState={{ checked: customModelSelected, disabled }}
          >
            <View style={localStyles.optionHeader}>
              <Text
                style={[
                  localStyles.optionLabel,
                  customModelSelected ? localStyles.optionLabelSelected : null,
                ]}
              >
                カスタム（モデル ID を直接入力）
              </Text>
              <View
                style={[
                  localStyles.radioIndicator,
                  customModelSelected ? localStyles.radioIndicatorSelected : null,
                ]}
              >
                {customModelSelected ? <View style={localStyles.radioIndicatorInner} /> : null}
              </View>
            </View>
            <Text style={localStyles.optionDescription}>
              任意の Gemini / Gemma モデル ID を指定して利用できます。
            </Text>
          </TouchableOpacity>

          {customModelSelected ? (
            <View style={localStyles.customInputBlock} testID="gemini-custom-model-block">
              {hasUnsavedCustomChange ? (
                <Text style={localStyles.unsavedBadgeText} testID="gemini-custom-unsaved-badge">
                  未保存の変更（保存すると反映されます）
                </Text>
              ) : null}
              <TextInput
                style={localStyles.customInput}
                value={customModelInput}
                onChangeText={onChangeCustomInput}
                placeholder="モデル ID を入力 (例: gemini-2.5-flash)"
                placeholderTextColor={Colors.gray}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!disabled}
                testID="gemini-custom-model-input"
                accessibilityLabel="カスタム Gemini モデル ID"
              />
              <TouchableOpacity
                style={[
                  settingsStyles.actionButton,
                  !canSaveCustom ? settingsStyles.actionButtonDisabled : null,
                ]}
                onPress={onSaveCustomModel}
                disabled={!canSaveCustom}
                testID="save-gemini-custom-model-button"
                accessibilityRole="button"
                accessibilityLabel="カスタムモデルを保存"
                accessibilityState={{ disabled: !canSaveCustom }}
              >
                <Text style={settingsStyles.actionButtonText}>
                  {saving ? '保存中...' : 'カスタムモデルを保存'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const localStyles = StyleSheet.create({
  block: {
    marginTop: 6,
    gap: 8,
  },
  stepLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderWidth: 1,
    borderColor: '#d7d7d7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: Colors.background,
  },
  summaryTextBlock: {
    flex: 1,
    gap: 2,
  },
  summaryModelName: {
    fontSize: 13,
    lineHeight: 18,
    color: Colors.text,
    fontWeight: '500',
  },
  summaryAction: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.primary,
    flexShrink: 0,
  },
  unsavedHint: {
    fontSize: 12,
    color: Colors.gray,
  },
  unsavedBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text,
    backgroundColor: '#fff3cd',
    alignSelf: 'flex-start',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  expandedList: {
    gap: 8,
  },
  optionCard: {
    borderWidth: 1,
    borderColor: '#d7d7d7',
    borderRadius: 10,
    padding: 12,
    backgroundColor: Colors.white,
    gap: 4,
  },
  optionCardSelected: {
    borderColor: Colors.primary,
    backgroundColor: '#f5f8ff',
  },
  optionCardDisabled: {
    opacity: 0.6,
  },
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
    paddingRight: 8,
  },
  optionLabelSelected: {
    color: Colors.primary,
  },
  optionDescription: {
    fontSize: 12,
    lineHeight: 17,
    color: Colors.gray,
  },
  radioIndicator: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#b0b0b0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioIndicatorSelected: {
    borderColor: Colors.primary,
  },
  radioIndicatorInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: Colors.primary,
  },
  customInputBlock: {
    gap: 8,
  },
  customInput: {
    borderWidth: 1,
    borderColor: '#d7d7d7',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.text,
    backgroundColor: Colors.white,
  },
});
