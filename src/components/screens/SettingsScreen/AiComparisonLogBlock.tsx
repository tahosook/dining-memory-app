import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { AiComparisonLogSummary } from '../../../database/services/aiComparisonLogRepository';
import { Colors } from '../../../constants/Colors';
import { formatComparisonLogBytes, type ComparisonLogActionState } from '../../../hooks/settings';
import { settingsStyles } from './settingsStyles';

/**
 * Renders the collapsible AI model comparison log summary, JSONL export, and delete controls.
 */
export function AiComparisonLogBlock({
  comparisonLogSummary,
  comparisonLogSummaryLoading,
  comparisonLogActionState,
  onExportComparisonLogs,
  onDeleteComparisonLogs,
}: {
  comparisonLogSummary: AiComparisonLogSummary;
  comparisonLogSummaryLoading: boolean;
  comparisonLogActionState: ComparisonLogActionState;
  onExportComparisonLogs: () => void;
  onDeleteComparisonLogs: () => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const comparisonLogEmpty = comparisonLogSummary.count === 0;
  const comparisonLogBusy = comparisonLogActionState !== 'idle';
  const summaryLabel = comparisonLogSummaryLoading
    ? '確認中...'
    : `${comparisonLogSummary.count}件（推定 ${formatComparisonLogBytes(comparisonLogSummary.estimatedBytes)}）`;

  return (
    <View style={localStyles.block} testID="ai-comparison-log-section">
      <TouchableOpacity
        style={localStyles.headerButton}
        onPress={() => setIsExpanded(current => !current)}
        testID="ai-comparison-log-toggle"
        accessibilityRole="button"
        accessibilityLabel={`AIモデル比較ログ（分析用） ${summaryLabel}`}
        accessibilityState={{ expanded: isExpanded }}
      >
        <View style={localStyles.headerTextBlock}>
          <Text style={localStyles.title}>AIモデル比較ログ（分析用）</Text>
          <Text style={localStyles.summaryText} testID="ai-comparison-log-summary">
            {summaryLabel}
          </Text>
        </View>
        <Text style={localStyles.chevron}>{isExpanded ? '閉じる ▴' : '開く ▾'}</Text>
      </TouchableOpacity>

      {isExpanded ? (
        <View style={localStyles.body} testID="ai-comparison-log-details">
          <Text style={localStyles.description}>
            撮影後や詳細編集で実行したローカル3モデル（有効時はクラウドAI候補も含む）の比較結果と採用傾向を、写真や位置情報を含まないテキスト形式（JSONL）で書き出して分析できます。
          </Text>
          <TouchableOpacity
            style={[
              settingsStyles.secondaryButton,
              comparisonLogEmpty || comparisonLogBusy ? settingsStyles.actionButtonDisabled : null,
            ]}
            onPress={onExportComparisonLogs}
            disabled={comparisonLogEmpty || comparisonLogBusy}
            testID="export-ai-comparison-logs-button"
            accessibilityRole="button"
            accessibilityLabel="AI比較ログを書き出す（JSONL）"
            accessibilityState={{ disabled: comparisonLogEmpty || comparisonLogBusy }}
          >
            <Text style={settingsStyles.secondaryButtonText}>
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
      ) : null}
    </View>
  );
}

const localStyles = StyleSheet.create({
  block: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e2e2e2',
    paddingTop: 12,
    marginTop: 4,
    gap: 10,
  },
  headerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 4,
  },
  headerTextBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 15,
    color: Colors.text,
    fontWeight: '600',
  },
  summaryText: {
    fontSize: 13,
    color: Colors.gray,
  },
  chevron: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.primary,
    flexShrink: 0,
  },
  body: {
    gap: 10,
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.text,
  },
});
