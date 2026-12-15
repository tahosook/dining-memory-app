import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  formatGeminiModelComparisonTitle,
  formatGeminiModelShortName,
  normalizeGeminiModelId,
} from '../../../ai/mealInputAssist/geminiConfig';
import type {
  MealInputAssistCuisineSuggestion,
  MealInputAssistTextSuggestion,
  MultiModelPredictionEntry,
  MultiModelPredictionsMap,
} from '../../../ai/mealInputAssist';
import { Colors } from '../../../constants/Colors';
import {
  COMPARISON_MODEL_IDS,
  type ComparisonModelId,
} from '../../../domain/ai/comparisonModelIds';
import { MEDIAPIPE_CLASSIFIER_MODEL_IDS } from '../../../domain/ai/mediapipeModelIds';
import type {
  MultiModelAssistAvailability,
  MultiModelSelectionState,
} from '../../../hooks/cameraCapture/useMultiModelCaptureAssist';
import { sanitizeTextForLog } from '../../../utils/logSanitizer';

const MODEL_BADGES: Record<ComparisonModelId, string> = {
  cooking_method_9class: '調理法 (9)',
  universal_dining_23class: '定番料理 (23)',
  personal_dual_dish: 'わたし専用',
  gemini_flash_lite: 'Gemini',
};

const LOCAL_MODEL_TITLES: Record<Exclude<ComparisonModelId, 'gemini_flash_lite'>, string> = {
  cooking_method_9class: '標準（調理法・9クラス）',
  universal_dining_23class: '汎用（定番料理・23クラス）',
  personal_dual_dish: 'わたし専用（主菜＋副菜）',
};

function getComparisonModelTitle(modelId: ComparisonModelId, geminiModelId: string): string {
  if (modelId === 'gemini_flash_lite') {
    return formatGeminiModelComparisonTitle(geminiModelId);
  }
  return LOCAL_MODEL_TITLES[modelId];
}

export type MultiModelAssistVariant = 'dark' | 'light';
export type MultiModelAssistMode = 'auto' | 'manual';

export interface MultiModelAssistUiProps {
  availability: MultiModelAssistAvailability;
  geminiEnabled?: boolean;
  geminiModelId?: string;
  isRunning: boolean;
  hasRun?: boolean;
  predictions: MultiModelPredictionsMap;
  selection: MultiModelSelectionState;
  noteDraftSkippedManual: boolean;
  noteDraftManualAppended: boolean;
  variant?: MultiModelAssistVariant;
  mode?: MultiModelAssistMode;
  testIDPrefix?: string;
  onRun?: () => Promise<void>;
  onRetry: () => Promise<void>;
  onRetryGemini?: () => Promise<void>;
  onAdoptModel: (modelId: ComparisonModelId) => void;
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
    ...(assist.geminiEnabled !== undefined ? { geminiEnabled: assist.geminiEnabled } : {}),
    ...(assist.geminiModelId !== undefined ? { geminiModelId: assist.geminiModelId } : {}),
    isRunning: assist.isRunning,
    ...(assist.hasRun !== undefined ? { hasRun: assist.hasRun } : {}),
    predictions: assist.predictions,
    selection: assist.selection,
    noteDraftSkippedManual: assist.noteDraftSkippedManual,
    noteDraftManualAppended: assist.noteDraftManualAppended,
    ...(assist.variant !== undefined ? { variant: assist.variant } : {}),
    ...(assist.mode !== undefined ? { mode: assist.mode } : {}),
    ...(assist.testIDPrefix !== undefined ? { testIDPrefix: assist.testIDPrefix } : {}),
    ...(assist.onRun !== undefined ? { onRun: assist.onRun } : {}),
    onRetry: assist.onRetry,
    ...(assist.onRetryGemini !== undefined ? { onRetryGemini: assist.onRetryGemini } : {}),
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

function formatGeminiErrorSummary(errorCode: string | null, errorMessage: string | null): string {
  const sanitizedDetail =
    typeof errorMessage === 'string'
      ? sanitizeTextForLog(errorMessage).replace(/\s+/g, ' ').trim()
      : '';

  switch (errorCode) {
    case 'E_GEMINI_OFFLINE':
      return 'オフラインのためスキップ';
    case 'E_GEMINI_TIMEOUT':
      return 'タイムアウトのためスキップ';
    case 'E_GEMINI_AUTH':
      return sanitizedDetail || 'APIキーを確認してください';
    case 'E_GEMINI_RATE_LIMIT':
      return sanitizedDetail || '利用上限のためスキップ';
    default:
      return sanitizedDetail || '取得できませんでした';
  }
}

function formatPredictionSummary(
  entry: MultiModelPredictionEntry,
  geminiElapsedSeconds?: number
): string {
  switch (entry.status) {
    case 'idle':
      return '待機中';
    case 'running':
      if (entry.modelId === 'gemini_flash_lite' && geminiElapsedSeconds !== undefined) {
        return `解析中... (${geminiElapsedSeconds}秒)`;
      }
      return '解析中...';
    case 'not_installed':
      return '未導入（設定画面で取得）';
    case 'error':
      return entry.modelId === 'gemini_flash_lite'
        ? formatGeminiErrorSummary(entry.errorCode, entry.errorMessage)
        : '解析に失敗しました';
    case 'success': {
      const mealName = entry.suggestions.mealNames[0]?.value;
      const cuisine = entry.suggestions.cuisineTypes[0]?.value;
      const hasNoteDraft = Boolean(entry.suggestions.noteDraft);
      const parts = [mealName, cuisine].filter((part): part is string => Boolean(part));
      if (parts.length === 0 && !hasNoteDraft) {
        return '候補なし';
      }
      return parts.length > 0 ? parts.join(' ・ ') : 'メモ下書き候補あり';
    }
  }
}

export const MultiModelAssistSection: React.FC<MultiModelAssistUiProps> = ({
  availability,
  geminiEnabled = false,
  geminiModelId,
  isRunning,
  hasRun = false,
  predictions,
  selection,
  noteDraftSkippedManual,
  noteDraftManualAppended,
  variant = 'dark',
  mode = 'auto',
  testIDPrefix = 'multi-model',
  onRun,
  onRetry,
  onRetryGemini,
  onAdoptModel,
  onSelectNone,
  onSelectMealNameChip,
  onSelectCuisineChip,
  onAppendSkippedNoteDraft,
}) => {
  const isLight = variant === 'light';
  const hasGeminiEntry = Boolean(predictions.gemini_flash_lite);
  const isGeminiRunning = predictions.gemini_flash_lite?.status === 'running';
  const showGeminiCopy = geminiEnabled || hasGeminiEntry;
  const activeGeminiModelId = normalizeGeminiModelId(
    predictions.gemini_flash_lite?.modelVersion ?? geminiModelId
  );
  const geminiShortName = formatGeminiModelShortName(activeGeminiModelId);
  const [geminiElapsedSeconds, setGeminiElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!isGeminiRunning) {
      setGeminiElapsedSeconds(0);
      return undefined;
    }

    const startedAt = Date.now();
    setGeminiElapsedSeconds(0);
    const interval = setInterval(() => {
      setGeminiElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);

    return () => {
      clearInterval(interval);
    };
  }, [isGeminiRunning]);

  if (availability.kind === 'disabled') {
    return (
      <View
        style={[styles.section, isLight && lightStyles.section]}
        testID={`${testIDPrefix}-assist-section`}
      >
        <View style={styles.header}>
          <Text style={[styles.title, isLight && lightStyles.title]}>AI候補を比較</Text>
          <View style={[styles.badgeDisabled, isLight && lightStyles.badgeDisabled]}>
            <Text style={[styles.badgeText, isLight && lightStyles.badgeText]}>無効</Text>
          </View>
        </View>
        <Text
          style={[styles.disabledText, isLight && lightStyles.disabledText]}
          testID={`${testIDPrefix}-assist-disabled-reason`}
        >
          {availability.reason}
        </Text>
      </View>
    );
  }

  if (mode === 'manual' && !hasRun && !isRunning) {
    const manualCtaText = showGeminiCopy ? '3モデル＋Geminiで候補を作成' : '3モデルで候補を作成';
    return (
      <View
        style={[styles.section, isLight && lightStyles.section]}
        testID={`${testIDPrefix}-assist-section`}
      >
        <View style={styles.header}>
          <View style={styles.headerTitles}>
            <Text style={[styles.title, isLight && lightStyles.title]}>AI候補を比較</Text>
            <Text style={[styles.subtitle, isLight && lightStyles.subtitle]}>
              {showGeminiCopy
                ? '写真から3モデル＋Geminiで候補を作成（任意）'
                : '写真から3モデルで候補を作成（任意）'}
            </Text>
          </View>
        </View>
        <TouchableOpacity
          style={[styles.runButton, isLight && lightStyles.runButton]}
          onPress={onRun ?? onRetry}
          testID={`${testIDPrefix}-assist-run-button`}
          accessibilityRole="button"
          accessibilityLabel={manualCtaText}
        >
          <Text style={styles.runButtonText}>{manualCtaText}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const allUninstalled =
    !isRunning &&
    MEDIAPIPE_CLASSIFIER_MODEL_IDS.every(id => predictions[id].status === 'not_installed') &&
    !hasGeminiEntry;

  const visibleModelIds: readonly ComparisonModelId[] = hasGeminiEntry
    ? COMPARISON_MODEL_IDS
    : MEDIAPIPE_CLASSIFIER_MODEL_IDS;

  const adoptedEntry =
    selection.kind === 'adopted' ? (predictions[selection.modelId] ?? null) : null;
  const isExplicitNone = selection.kind === 'explicit_none';

  return (
    <View
      style={[styles.section, isLight && lightStyles.section]}
      testID={`${testIDPrefix}-assist-section`}
    >
      <View style={styles.header}>
        <View style={styles.headerTitles}>
          <Text style={[styles.title, isLight && lightStyles.title]}>AI候補を比較</Text>
          <Text style={[styles.subtitle, isLight && lightStyles.subtitle]}>
            {mode === 'manual'
              ? showGeminiCopy
                ? '3モデル＋Geminiを比較・1つ選んで反映'
                : '3モデルを比較・1つ選んで反映'
              : showGeminiCopy
                ? '3モデル＋Gemini並行解析・1つ選んで反映'
                : '3モデル自動解析・1つ選んで反映'}
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.retryButton,
            isLight && lightStyles.retryButton,
            isRunning && styles.buttonDisabled,
          ]}
          onPress={onRetry}
          disabled={isRunning}
          testID={`${testIDPrefix}-assist-retry-button`}
          accessibilityRole="button"
          accessibilityLabel={showGeminiCopy ? '全候補を再実行' : '3モデルを再実行'}
          accessibilityState={{ disabled: isRunning, busy: isRunning }}
        >
          <Text style={[styles.retryButtonText, isLight && lightStyles.retryButtonText]}>
            {isRunning ? '解析中' : '再実行'}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.rowsContainer}>
        {visibleModelIds.map(modelId => {
          const entry = predictions[modelId];
          if (!entry) {
            return null;
          }
          const adoptable = isModelAdoptable(entry);
          const isAdopted = selection.kind === 'adopted' && selection.modelId === modelId;
          const summary = formatPredictionSummary(
            entry,
            modelId === 'gemini_flash_lite' ? geminiElapsedSeconds : undefined
          );
          const showGeminiRetry =
            modelId === 'gemini_flash_lite' && entry.status === 'error' && Boolean(onRetryGemini);

          const rowContent = (
            <View style={styles.modelRowContent}>
              <View style={[styles.modelBadge, isLight && lightStyles.modelBadge]}>
                <Text
                  style={[styles.modelBadgeText, isLight && lightStyles.modelBadgeText]}
                  testID={`${testIDPrefix}-badge-${modelId}`}
                >
                  {MODEL_BADGES[modelId]}
                </Text>
              </View>
              <View style={styles.summaryContainer}>
                {modelId === 'gemini_flash_lite' ? (
                  <Text
                    style={[styles.geminiModelTag, isLight && lightStyles.geminiModelTag]}
                    numberOfLines={1}
                    testID={`${testIDPrefix}-gemini-model-name`}
                  >
                    {geminiShortName}
                  </Text>
                ) : null}
                {entry.status === 'running' ? (
                  <View style={styles.runningInline}>
                    <ActivityIndicator
                      size="small"
                      color={isLight ? Colors.primary : Colors.white}
                    />
                    <Text
                      style={[styles.summaryMuted, isLight && lightStyles.summaryMuted]}
                      testID={`${testIDPrefix}-summary-${modelId}`}
                    >
                      {summary}
                    </Text>
                  </View>
                ) : (
                  <Text
                    style={[
                      styles.summaryText,
                      isLight && lightStyles.summaryText,
                      (!adoptable || entry.status !== 'success') && [
                        styles.summaryMuted,
                        isLight && lightStyles.summaryMuted,
                      ],
                    ]}
                    numberOfLines={
                      entry.modelId === 'gemini_flash_lite' && entry.status === 'error' ? 3 : 2
                    }
                    testID={`${testIDPrefix}-summary-${modelId}`}
                  >
                    {summary}
                  </Text>
                )}
              </View>
            </View>
          );

          if (showGeminiRetry) {
            return (
              <View
                key={modelId}
                style={[styles.modelRow, isLight && lightStyles.modelRow]}
                testID={`${testIDPrefix}-row-${modelId}`}
              >
                {rowContent}
                <TouchableOpacity
                  style={[styles.retryButton, isLight && lightStyles.retryButton]}
                  onPress={onRetryGemini}
                  testID={`${testIDPrefix}-gemini-retry-button`}
                  accessibilityRole="button"
                  accessibilityLabel="Geminiだけ再試行"
                >
                  <Text style={[styles.retryButtonText, isLight && lightStyles.retryButtonText]}>
                    再試行
                  </Text>
                </TouchableOpacity>
              </View>
            );
          }

          return (
            <TouchableOpacity
              key={modelId}
              style={[
                styles.modelRow,
                isLight && lightStyles.modelRow,
                isAdopted && (isLight ? lightStyles.modelRowAdopted : styles.modelRowAdopted),
                !adoptable && !isAdopted && styles.modelRowInactive,
              ]}
              onPress={() => onAdoptModel(modelId)}
              disabled={!adoptable}
              testID={`${testIDPrefix}-row-${modelId}`}
              accessibilityRole="button"
              accessibilityLabel={`${getComparisonModelTitle(modelId, activeGeminiModelId)}: ${summary}`}
              accessibilityState={{ selected: isAdopted, disabled: !adoptable }}
            >
              {rowContent}

              <View
                style={[
                  styles.adoptPill,
                  isLight && lightStyles.adoptPill,
                  isAdopted && styles.adoptPillSelected,
                  !adoptable && styles.adoptPillDisabled,
                ]}
                testID={`${testIDPrefix}-adopt-button-${modelId}`}
              >
                <Text
                  style={[
                    styles.adoptPillText,
                    isLight && lightStyles.adoptPillText,
                    isAdopted && styles.adoptPillTextSelected,
                  ]}
                >
                  {isAdopted ? '採用中' : '採用'}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {allUninstalled ? (
        <Text
          style={[styles.hintText, isLight && lightStyles.hintText]}
          testID={`${testIDPrefix}-assist-uninstalled-hint`}
        >
          モデルが未導入です。設定画面からモデルを取得できます。
        </Text>
      ) : null}

      <TouchableOpacity
        style={[
          styles.selectNoneButton,
          isLight && lightStyles.selectNoneButton,
          isExplicitNone &&
            (isLight ? lightStyles.selectNoneButtonSelected : styles.selectNoneButtonSelected),
        ]}
        onPress={onSelectNone}
        testID={`${testIDPrefix}-select-none-button`}
        accessibilityRole="button"
        accessibilityLabel="どれも選ばない"
        accessibilityState={{ selected: isExplicitNone }}
      >
        <Text
          style={[
            styles.selectNoneButtonText,
            isLight && lightStyles.selectNoneButtonText,
            isExplicitNone &&
              (isLight
                ? lightStyles.selectNoneButtonTextSelected
                : styles.selectNoneButtonTextSelected),
          ]}
        >
          {isExplicitNone ? 'どれも選ばない（選択中）' : 'どれも選ばない'}
        </Text>
      </TouchableOpacity>

      {selection.kind === 'adopted' && adoptedEntry ? (
        <View
          style={[styles.adoptedPanel, isLight && lightStyles.adoptedPanel]}
          testID={`${testIDPrefix}-adopted-panel`}
        >
          <Text
            style={[styles.adoptedLabel, isLight && lightStyles.adoptedLabel]}
            testID={`${testIDPrefix}-adopted-label`}
          >
            採用中: {getComparisonModelTitle(selection.modelId, activeGeminiModelId)}
          </Text>

          {adoptedEntry.suggestions.mealNames.length > 0 ? (
            <View style={styles.chipsGroup}>
              <Text style={[styles.chipsGroupLabel, isLight && lightStyles.chipsGroupLabel]}>
                料理名サジェスト:
              </Text>
              <View style={styles.chipsWrap}>
                {adoptedEntry.suggestions.mealNames.map((item, index) => {
                  const isRankSelected = selection.selectedMealNameRank === index + 1;
                  return (
                    <TouchableOpacity
                      key={`${selection.modelId}-meal-${index}-${item.value}`}
                      style={[
                        styles.chip,
                        isLight && lightStyles.chip,
                        isRankSelected && styles.chipSelected,
                      ]}
                      onPress={() => onSelectMealNameChip(item, index + 1)}
                      testID={`${testIDPrefix}-meal-chip-${index}`}
                      accessibilityRole="button"
                      accessibilityLabel={`料理名を${item.value}に設定`}
                      accessibilityState={{ selected: isRankSelected }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          isLight && lightStyles.chipText,
                          isRankSelected && styles.chipTextSelected,
                        ]}
                      >
                        {item.value}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ) : null}

          {adoptedEntry.suggestions.cuisineTypes.length > 0 ? (
            <View style={styles.chipsGroup}>
              <Text style={[styles.chipsGroupLabel, isLight && lightStyles.chipsGroupLabel]}>
                ジャンルサジェスト:
              </Text>
              <View style={styles.chipsWrap}>
                {adoptedEntry.suggestions.cuisineTypes.map((item, index) => (
                  <TouchableOpacity
                    key={`${selection.modelId}-cuisine-${index}-${item.value}`}
                    style={[styles.chip, isLight && lightStyles.chip]}
                    onPress={() => onSelectCuisineChip(item)}
                    testID={`${testIDPrefix}-cuisine-chip-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={`ジャンルを${item.value}に設定`}
                  >
                    <Text style={[styles.chipText, isLight && lightStyles.chipText]}>
                      {item.value}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          {adoptedEntry.suggestions.noteDraft ? (
            noteDraftSkippedManual ? (
              <View
                style={[styles.noteDraftSkipBox, isLight && lightStyles.noteDraftSkipBox]}
                testID={`${testIDPrefix}-notedraft-skip-box`}
              >
                <Text
                  style={[styles.noteDraftPreviewText, isLight && lightStyles.noteDraftPreviewText]}
                >
                  {adoptedEntry.suggestions.noteDraft.value}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.noteDraftAppendButton,
                    isLight && lightStyles.noteDraftAppendButton,
                    noteDraftManualAppended && styles.buttonDisabled,
                  ]}
                  onPress={onAppendSkippedNoteDraft}
                  disabled={noteDraftManualAppended}
                  testID={`${testIDPrefix}-notedraft-append-button`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: noteDraftManualAppended }}
                >
                  <Text
                    style={[
                      styles.noteDraftAppendButtonText,
                      isLight && lightStyles.noteDraftAppendButtonText,
                    ]}
                  >
                    {noteDraftManualAppended
                      ? 'メモの末尾へ追記しました'
                      : '手入力メモがあるためスキップ（末尾に追記）'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text
                style={[styles.noteDraftAutoHint, isLight && lightStyles.noteDraftAutoHint]}
                testID={`${testIDPrefix}-notedraft-autofilled-hint`}
              >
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
  chipTextSelected: {
    color: Colors.white,
  },
  runButton: {
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
  },
  runButtonText: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '700',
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
  geminiModelTag: {
    color: '#9fb3c8',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
});

const lightStyles = StyleSheet.create({
  section: {
    backgroundColor: '#f8f9fa',
    borderColor: '#dee2e6',
  },
  title: {
    color: Colors.text,
  },
  subtitle: {
    color: Colors.gray,
  },
  badgeDisabled: {
    backgroundColor: '#e9ecef',
  },
  badgeText: {
    color: Colors.text,
  },
  disabledText: {
    color: Colors.gray,
  },
  retryButton: {
    backgroundColor: '#e9ecef',
  },
  retryButtonText: {
    color: Colors.text,
  },
  runButton: {
    backgroundColor: Colors.primary,
  },
  modelRow: {
    borderColor: '#dee2e6',
    backgroundColor: Colors.white,
  },
  modelRowAdopted: {
    borderColor: Colors.primary,
    backgroundColor: '#eef6ff',
  },
  modelBadge: {
    backgroundColor: '#e9ecef',
  },
  modelBadgeText: {
    color: Colors.text,
  },
  summaryText: {
    color: Colors.text,
  },
  summaryMuted: {
    color: Colors.gray,
  },
  adoptPill: {
    backgroundColor: '#e9ecef',
  },
  adoptPillText: {
    color: Colors.text,
  },
  hintText: {
    color: Colors.gray,
  },
  selectNoneButton: {
    borderColor: '#ced4da',
    backgroundColor: Colors.white,
  },
  selectNoneButtonSelected: {
    borderColor: Colors.text,
    backgroundColor: '#e9ecef',
  },
  selectNoneButtonText: {
    color: Colors.text,
  },
  selectNoneButtonTextSelected: {
    color: Colors.text,
  },
  adoptedPanel: {
    backgroundColor: Colors.white,
    borderColor: '#dee2e6',
  },
  adoptedLabel: {
    color: Colors.text,
  },
  chipsGroupLabel: {
    color: Colors.gray,
  },
  chip: {
    backgroundColor: '#f1f3f5',
    borderColor: '#ced4da',
  },
  chipText: {
    color: Colors.text,
  },
  noteDraftAutoHint: {
    color: '#1b6e35',
  },
  noteDraftSkipBox: {
    backgroundColor: '#f1f3f5',
  },
  noteDraftPreviewText: {
    color: Colors.text,
  },
  noteDraftAppendButton: {
    backgroundColor: Colors.primary,
  },
  noteDraftAppendButtonText: {
    color: Colors.white,
  },
  geminiModelTag: {
    color: Colors.gray,
  },
});
