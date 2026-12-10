import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  type MealInputAssistCuisineSuggestion,
  type MealInputAssistTextSuggestion,
  type MediaPipeClassifierModelId,
  type MultiModelPredictionEntry,
  type MultiModelPredictionsMap,
} from '../../../ai/mealInputAssist';
import { Colors } from '../../../constants/Colors';
import { MEDIAPIPE_CLASSIFIER_MODEL_IDS } from '../../../domain/ai/mediapipeModelIds';
import type {
  MultiModelAssistAvailability,
  MultiModelSelectionState,
} from '../../../hooks/cameraCapture/useMultiModelCaptureAssist';

const MODEL_BADGES: Record<MediaPipeClassifierModelId, string> = {
  cooking_method_9class: '調理法 (9)',
  universal_dining_23class: '定番料理 (23)',
  personal_dual_dish: 'わたし専用',
};

const MODEL_TITLES: Record<MediaPipeClassifierModelId, string> = {
  cooking_method_9class: '標準（調理法・9クラス）',
  universal_dining_23class: '汎用（定番料理・23クラス）',
  personal_dual_dish: 'わたし専用（主菜＋副菜）',
};

export interface MultiModelAssistUiProps {
  availability: MultiModelAssistAvailability;
  isRunning: boolean;
  predictions: MultiModelPredictionsMap;
  selection: MultiModelSelectionState;
  noteDraftSkippedManual: boolean;
  noteDraftManualAppended: boolean;
  onRetry: () => Promise<void>;
  onAdoptModel: (modelId: MediaPipeClassifierModelId) => void;
  onSelectNone: () => void;
  onSelectMealNameChip: (suggestion: MealInputAssistTextSuggestion, rank: number) => void;
  onSelectCuisineChip: (suggestion: MealInputAssistCuisineSuggestion) => void;
  onAppendSkippedNoteDraft: () => void;
}

export interface MultiModelCaptureAssistHookLike extends MultiModelAssistUiProps {}

export function buildMultiModelAssistUiProps(
  assist: MultiModelCaptureAssistHookLike
): MultiModelAssistUiProps {
  return {
    availability: assist.availability,
    isRunning: assist.isRunning,
    predictions: assist.predictions,
    selection: assist.selection,
    noteDraftSkippedManual: assist.noteDraftSkippedManual,
    noteDraftManualAppended: assist.noteDraftManualAppended,
    onRetry: assist.onRetry,
    onAdoptModel: assist.onAdoptModel,
    onSelectNone: assist.onSelectNone,
    onSelectMealNameChip: assist.onSelectMealNameChip,
    onSelectCuisineChip: assist.onSelectCuisineChip,
    onAppendSkippedNoteDraft: assist.onAppendSkippedNoteDraft,
  };
}

function isModelAdoptable(entry: MultiModelPredictionEntry): boolean {
  if (entry.status !== 'success') {
    return false;
  }
  return (
    entry.suggestions.mealNames.length > 0 ||
    entry.suggestions.cuisineTypes.length > 0 ||
    Boolean(entry.suggestions.noteDraft)
  );
}

function formatPredictionSummary(entry: MultiModelPredictionEntry): string {
  switch (entry.status) {
    case 'idle':
      return '待機中';
    case 'running':
      return '解析中...';
    case 'not_installed':
      return '未導入（設定画面で取得）';
    case 'error':
      return '解析に失敗しました';
    case 'success': {
      const mealName = entry.suggestions.mealNames[0]?.value;
      const cuisine = entry.suggestions.cuisineTypes[0]?.value;
      const hasNoteDraft =
        entry.modelId === 'personal_dual_dish' && Boolean(entry.suggestions.noteDraft);
      const parts = [mealName, cuisine].filter((part): part is string => Boolean(part));
      if (parts.length === 0 && !hasNoteDraft) {
        return '候補なし';
      }
      const base = parts.length > 0 ? parts.join(' ・ ') : 'メモ下書き候補あり';
      return hasNoteDraft && parts.length > 0 ? `${base} [メモあり]` : base;
    }
  }
}

export const MultiModelAssistSection: React.FC<MultiModelAssistUiProps> = ({
  availability,
  isRunning,
  predictions,
  selection,
  noteDraftSkippedManual,
  noteDraftManualAppended,
  onRetry,
  onAdoptModel,
  onSelectNone,
  onSelectMealNameChip,
  onSelectCuisineChip,
  onAppendSkippedNoteDraft,
}) => {
  if (availability.kind === 'disabled') {
    return (
      <View style={styles.section} testID="multi-model-assist-section">
        <View style={styles.header}>
          <Text style={styles.title}>AI候補を比較</Text>
          <View style={styles.badgeDisabled}>
            <Text style={styles.badgeText}>無効</Text>
          </View>
        </View>
        <Text style={styles.disabledText} testID="multi-model-assist-disabled-reason">
          {availability.reason}
        </Text>
      </View>
    );
  }

  const allUninstalled =
    !isRunning &&
    MEDIAPIPE_CLASSIFIER_MODEL_IDS.every(id => predictions[id].status === 'not_installed');

  const adoptedEntry = selection.kind === 'adopted' ? predictions[selection.modelId] : null;
  const isExplicitNone = selection.kind === 'explicit_none';

  return (
    <View style={styles.section} testID="multi-model-assist-section">
      <View style={styles.header}>
        <View style={styles.headerTitles}>
          <Text style={styles.title}>AI候補を比較</Text>
          <Text style={styles.subtitle}>3モデル自動解析・1つ選んで反映</Text>
        </View>
        <TouchableOpacity
          style={[styles.retryButton, isRunning && styles.buttonDisabled]}
          onPress={onRetry}
          disabled={isRunning}
          testID="multi-model-assist-retry-button"
          accessibilityRole="button"
          accessibilityLabel="3モデルを再実行"
          accessibilityState={{ disabled: isRunning, busy: isRunning }}
        >
          <Text style={styles.retryButtonText}>{isRunning ? '解析中' : '再実行'}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.rowsContainer}>
        {MEDIAPIPE_CLASSIFIER_MODEL_IDS.map(modelId => {
          const entry = predictions[modelId];
          const adoptable = isModelAdoptable(entry);
          const isAdopted = selection.kind === 'adopted' && selection.modelId === modelId;
          const summary = formatPredictionSummary(entry);

          return (
            <TouchableOpacity
              key={modelId}
              style={[
                styles.modelRow,
                isAdopted && styles.modelRowAdopted,
                !adoptable && !isAdopted && styles.modelRowInactive,
              ]}
              onPress={() => onAdoptModel(modelId)}
              disabled={!adoptable}
              testID={`multi-model-row-${modelId}`}
              accessibilityRole="button"
              accessibilityLabel={`${MODEL_TITLES[modelId]}: ${summary}`}
              accessibilityState={{ selected: isAdopted, disabled: !adoptable }}
            >
              <View style={styles.modelRowContent}>
                <View style={styles.modelBadge}>
                  <Text style={styles.modelBadgeText} testID={`multi-model-badge-${modelId}`}>
                    {MODEL_BADGES[modelId]}
                  </Text>
                </View>
                <View style={styles.summaryContainer}>
                  {entry.status === 'running' ? (
                    <View style={styles.runningInline}>
                      <ActivityIndicator size="small" color={Colors.white} />
                      <Text style={styles.summaryMuted}>{summary}</Text>
                    </View>
                  ) : (
                    <Text
                      style={[
                        styles.summaryText,
                        (!adoptable || entry.status !== 'success') && styles.summaryMuted,
                      ]}
                      numberOfLines={2}
                      testID={`multi-model-summary-${modelId}`}
                    >
                      {summary}
                    </Text>
                  )}
                </View>
              </View>

              <View
                style={[
                  styles.adoptPill,
                  isAdopted && styles.adoptPillSelected,
                  !adoptable && styles.adoptPillDisabled,
                ]}
                testID={`multi-model-adopt-button-${modelId}`}
              >
                <Text style={[styles.adoptPillText, isAdopted && styles.adoptPillTextSelected]}>
                  {isAdopted ? '採用中' : '採用'}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {allUninstalled ? (
        <Text style={styles.hintText} testID="multi-model-assist-uninstalled-hint">
          モデルが未導入です。設定画面からモデルを取得できます。
        </Text>
      ) : null}

      <TouchableOpacity
        style={[styles.selectNoneButton, isExplicitNone && styles.selectNoneButtonSelected]}
        onPress={onSelectNone}
        testID="multi-model-select-none-button"
        accessibilityRole="button"
        accessibilityLabel="どれも選ばない"
        accessibilityState={{ selected: isExplicitNone }}
      >
        <Text
          style={[
            styles.selectNoneButtonText,
            isExplicitNone && styles.selectNoneButtonTextSelected,
          ]}
        >
          {isExplicitNone ? 'どれも選ばない（選択中）' : 'どれも選ばない'}
        </Text>
      </TouchableOpacity>

      {selection.kind === 'adopted' && adoptedEntry ? (
        <View style={styles.adoptedPanel} testID="multi-model-adopted-panel">
          <Text style={styles.adoptedLabel} testID="multi-model-adopted-label">
            採用中: {MODEL_TITLES[selection.modelId]}
          </Text>

          {adoptedEntry.suggestions.mealNames.length > 0 ? (
            <View style={styles.chipsGroup}>
              <Text style={styles.chipsGroupLabel}>料理名サジェスト:</Text>
              <View style={styles.chipsWrap}>
                {adoptedEntry.suggestions.mealNames.map((item, index) => {
                  const isRankSelected = selection.selectedMealNameRank === index + 1;
                  return (
                    <TouchableOpacity
                      key={`${selection.modelId}-meal-${index}-${item.value}`}
                      style={[styles.chip, isRankSelected && styles.chipSelected]}
                      onPress={() => onSelectMealNameChip(item, index + 1)}
                      testID={`multi-model-meal-chip-${index}`}
                      accessibilityRole="button"
                      accessibilityLabel={`料理名を${item.value}に設定`}
                      accessibilityState={{ selected: isRankSelected }}
                    >
                      <Text style={styles.chipText}>{item.value}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ) : null}

          {adoptedEntry.suggestions.cuisineTypes.length > 0 ? (
            <View style={styles.chipsGroup}>
              <Text style={styles.chipsGroupLabel}>ジャンルサジェスト:</Text>
              <View style={styles.chipsWrap}>
                {adoptedEntry.suggestions.cuisineTypes.map((item, index) => (
                  <TouchableOpacity
                    key={`${selection.modelId}-cuisine-${index}-${item.value}`}
                    style={styles.chip}
                    onPress={() => onSelectCuisineChip(item)}
                    testID={`multi-model-cuisine-chip-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={`ジャンルを${item.value}に設定`}
                  >
                    <Text style={styles.chipText}>{item.value}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          {selection.modelId === 'personal_dual_dish' && adoptedEntry.suggestions.noteDraft ? (
            noteDraftSkippedManual ? (
              <View style={styles.noteDraftSkipBox} testID="multi-model-notedraft-skip-box">
                <Text style={styles.noteDraftPreviewText}>
                  {adoptedEntry.suggestions.noteDraft.value}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.noteDraftAppendButton,
                    noteDraftManualAppended && styles.buttonDisabled,
                  ]}
                  onPress={onAppendSkippedNoteDraft}
                  disabled={noteDraftManualAppended}
                  testID="multi-model-notedraft-append-button"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: noteDraftManualAppended }}
                >
                  <Text style={styles.noteDraftAppendButtonText}>
                    {noteDraftManualAppended
                      ? 'メモの末尾へ追記しました'
                      : '手入力メモがあるためスキップ（末尾に追記）'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={styles.noteDraftAutoHint} testID="multi-model-notedraft-autofilled-hint">
                メモ欄に下書きを自動入力しました
              </Text>
            )
          ) : null}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  section: {
    borderRadius: 12,
    padding: 12,
    gap: 10,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderColor: 'rgba(255,255,255,0.12)',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  headerTitles: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    color: '#c7d4dd',
    fontSize: 12,
  },
  badgeDisabled: {
    backgroundColor: 'rgba(108,117,125,0.35)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  disabledText: {
    color: '#d7dce1',
    fontSize: 13,
    lineHeight: 18,
  },
  retryButton: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  retryButtonText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  rowsContainer: {
    gap: 8,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  modelRowAdopted: {
    borderColor: Colors.primary,
    backgroundColor: 'rgba(33,150,243,0.18)',
  },
  modelRowInactive: {
    opacity: 0.72,
  },
  modelRowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modelBadge: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  modelBadgeText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  summaryContainer: {
    flex: 1,
  },
  runningInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryText: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  summaryMuted: {
    color: '#b8c4ce',
    fontSize: 12,
    fontWeight: '500',
  },
  adoptPill: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  adoptPillSelected: {
    backgroundColor: Colors.primary,
  },
  adoptPillDisabled: {
    opacity: 0.4,
  },
  adoptPillText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  adoptPillTextSelected: {
    color: Colors.white,
  },
  hintText: {
    color: '#d7dce1',
    fontSize: 12,
    lineHeight: 17,
  },
  selectNoneButton: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingVertical: 9,
    alignItems: 'center',
  },
  selectNoneButtonSelected: {
    borderColor: Colors.white,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  selectNoneButtonText: {
    color: '#d7dce1',
    fontSize: 13,
    fontWeight: '600',
  },
  selectNoneButtonTextSelected: {
    color: Colors.white,
  },
  adoptedPanel: {
    borderRadius: 10,
    padding: 10,
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  adoptedLabel: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  chipsGroup: {
    gap: 6,
  },
  chipsGroupLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 12,
    fontWeight: '600',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderColor: 'rgba(255,255,255,0.25)',
  },
  chipSelected: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  chipText: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '500',
  },
  noteDraftAutoHint: {
    color: '#bde4c8',
    fontSize: 12,
    fontWeight: '600',
  },
  noteDraftSkipBox: {
    gap: 6,
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  noteDraftPreviewText: {
    color: Colors.white,
    fontSize: 12,
    lineHeight: 17,
  },
  noteDraftAppendButton: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: Colors.white,
  },
  noteDraftAppendButtonText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
});
