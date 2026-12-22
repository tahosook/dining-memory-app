import type { AiAssistState } from '../../../hooks/settings/useSettingsAiInputAssist';

/** Formats a local AI model installation status into a Japanese UI badge label. */
export function formatModelStatusLabel(
  status: 'not_installed' | 'ready' | 'error' | 'downloading'
): string {
  switch (status) {
    case 'ready':
      return '利用可能';
    case 'error':
      return 'エラー';
    case 'downloading':
      return 'ダウンロード中';
    default:
      return '未導入';
  }
}

/** Formats the top-level AI input assist readiness state into a Japanese status label. */
export function formatAiAssistStateLabel(status: AiAssistState): string {
  switch (status) {
    case 'checking':
      return '確認中';
    case 'ready':
      return '利用可能';
    default:
      return '未準備';
  }
}

/** Returns the descriptive summary copy corresponding to the AI input assist state. */
export function buildAiAssistDescription(status: AiAssistState): string {
  switch (status) {
    case 'checking':
      return '端末内AIの利用可否を確認しています。';
    case 'ready':
      return '撮影後や詳細編集で、端末内の3モデルから候補を提案します。既定では写真を外部送信しません。';
    default:
      return 'この端末・ビルドでは現在 AI 入力補助を利用できません。';
  }
}
