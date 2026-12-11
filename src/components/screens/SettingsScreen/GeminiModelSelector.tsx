import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  formatGeminiModelShortName,
  GEMINI_MODEL_PRESETS,
  type GeminiPresetModelId,
} from '../../../ai/mealInputAssist';
import { Colors } from '../../../constants/Colors';
import { settingsStyles } from './settingsStyles';

/**
 * Renders the Gemini/Gemma model preset selector and custom model ID direct input inside SettingsScreen.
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
  const canSaveCustom = !disabled && customModelInput.trim().length > 0;
  const activeSummary = `${formatGeminiModelShortName(selectedModelId)} (${selectedModelId})`;

  return (
    <View style={localStyles.block} testID="gemini-model-selection-section">
      <Text style={localStyles.title}>使用モデル</Text>
      <Text style={settingsStyles.metaText} testID="gemini-selected-model-summary">
        選択中: {activeSummary}
      </Text>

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
            accessibilityState={{ selected: isSelected, disabled }}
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
        accessibilityState={{ selected: customModelSelected, disabled }}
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
  );
}

const localStyles = StyleSheet.create({
  block: {
    marginTop: 8,
    gap: 8,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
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
