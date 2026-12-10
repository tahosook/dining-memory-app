import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import {
  aiComparisonLogRepository,
  type AiComparisonLogSummary,
} from '../../database/services/aiComparisonLogRepository';
import { sanitizeLogObject } from '../../utils/logSanitizer';

export type ComparisonLogActionState = 'idle' | 'exporting' | 'deleting';

/**
 * Formats a byte count into a compact human-readable label (B / KB / MB).
 */
export function formatComparisonLogBytes(bytes: number): string {
  if (bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Manages AI model comparison analytics logs (summary, JSONL export, and deletion)
 * for SettingsScreen.
 */
export function useSettingsAiComparisonLogs() {
  const [comparisonLogSummary, setComparisonLogSummary] = useState<AiComparisonLogSummary>({
    count: 0,
    estimatedBytes: 0,
  });
  const [comparisonLogSummaryLoading, setComparisonLogSummaryLoading] = useState(false);
  const [comparisonLogActionState, setComparisonLogActionState] =
    useState<ComparisonLogActionState>('idle');

  const loadComparisonLogSummary = useCallback(async () => {
    setComparisonLogSummaryLoading(true);
    try {
      const summary = await aiComparisonLogRepository.getSummary();
      setComparisonLogSummary(summary);
    } catch (error) {
      console.warn('Failed to load AI comparison log summary:', sanitizeLogObject(error));
    } finally {
      setComparisonLogSummaryLoading(false);
    }
  }, []);

  const handleExportComparisonLogs = useCallback(async () => {
    setComparisonLogActionState('exporting');
    try {
      const result = await aiComparisonLogRepository.exportLogsAsJsonl();
      Alert.alert(
        'エクスポート完了',
        `AI比較ログ ${result.count}件（${formatComparisonLogBytes(result.byteSize)}）を JSONL 形式で書き出しました。`
      );
    } catch (error) {
      console.error('Failed to export AI comparison logs:', sanitizeLogObject(error));
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'AI比較ログの書き出しに失敗しました。';
      Alert.alert('エクスポート失敗', message);
    } finally {
      setComparisonLogActionState('idle');
    }
  }, []);

  const handleDeleteComparisonLogs = useCallback(() => {
    Alert.alert(
      'AI比較ログを削除',
      '端末内に保存されたAIモデルの比較ログをすべて削除します。食事記録や写真は削除されません。この操作は元に戻せません。',
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '削除する',
          style: 'destructive',
          onPress: async () => {
            setComparisonLogActionState('deleting');
            try {
              await aiComparisonLogRepository.clearAllLogs();
              await loadComparisonLogSummary();
              Alert.alert('削除完了', 'AI比較ログを削除しました。');
            } catch (error) {
              console.error('Failed to delete AI comparison logs:', sanitizeLogObject(error));
              Alert.alert(
                '削除に失敗しました',
                'AI比較ログの削除に失敗しました。もう一度お試しください。'
              );
            } finally {
              setComparisonLogActionState('idle');
            }
          },
        },
      ]
    );
  }, [loadComparisonLogSummary]);

  return {
    comparisonLogSummary,
    comparisonLogSummaryLoading,
    comparisonLogActionState,
    loadComparisonLogSummary,
    handleExportComparisonLogs,
    handleDeleteComparisonLogs,
  };
}
