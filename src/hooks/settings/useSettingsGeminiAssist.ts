import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import {
  geminiAssistConfigStore,
  type GeminiAssistConfigStatus,
} from '../../database/services/geminiAssistConfigStore';
import { sanitizeLogObject } from '../../utils/logSanitizer';

export type GeminiActionState = 'idle' | 'saving' | 'deleting';

/**
 * Manages Gemini Flash-Lite opt-in toggle and API key configuration for SettingsScreen.
 */
export function useSettingsGeminiAssist() {
  const [geminiConfigStatus, setGeminiConfigStatus] = useState<GeminiAssistConfigStatus>({
    enabled: false,
    hasApiKey: false,
    maskedApiKey: null,
  });
  const [geminiConfigLoading, setGeminiConfigLoading] = useState(true);
  const [geminiActionState, setGeminiActionState] = useState<GeminiActionState>('idle');
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState('');

  const loadGeminiConfig = useCallback(async () => {
    setGeminiConfigLoading(true);
    try {
      const status = await geminiAssistConfigStore.getStatus();
      setGeminiConfigStatus(status);
    } catch (error) {
      console.warn('Failed to load Gemini assist configuration:', sanitizeLogObject(error));
    } finally {
      setGeminiConfigLoading(false);
    }
  }, []);

  const handleToggleGeminiAssist = useCallback(async (nextValue: boolean) => {
    setGeminiActionState('saving');
    try {
      const nextStatus = await geminiAssistConfigStore.setEnabled(nextValue);
      setGeminiConfigStatus(nextStatus);
    } catch (error) {
      console.warn('Failed to update Gemini assist toggle:', sanitizeLogObject(error));
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Gemini 設定の更新に失敗しました。';
      Alert.alert('設定を更新できません', message);
    } finally {
      setGeminiActionState('idle');
    }
  }, []);

  const handleSaveGeminiApiKey = useCallback(async () => {
    setGeminiActionState('saving');
    try {
      const nextStatus = await geminiAssistConfigStore.setApiKey(geminiApiKeyInput);
      setGeminiConfigStatus(nextStatus);
      setGeminiApiKeyInput('');
      Alert.alert('保存完了', 'Gemini API キーを端末内に保存しました。');
    } catch (error) {
      console.warn('Failed to save Gemini API key:', sanitizeLogObject(error));
      const message =
        error instanceof Error && error.message ? error.message : 'API キーの保存に失敗しました。';
      Alert.alert('保存できません', message);
    } finally {
      setGeminiActionState('idle');
    }
  }, [geminiApiKeyInput]);

  const handleClearGeminiApiKey = useCallback(() => {
    Alert.alert(
      'Gemini API キーを削除',
      '保存されている Gemini API キーを削除し、Gemini 候補をオフにします。食事記録やローカルモデルは削除されません。',
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '削除する',
          style: 'destructive',
          onPress: async () => {
            setGeminiActionState('deleting');
            try {
              const nextStatus = await geminiAssistConfigStore.clearApiKey();
              setGeminiConfigStatus(nextStatus);
              setGeminiApiKeyInput('');
              Alert.alert('削除完了', 'Gemini API キーを削除しました。');
            } catch (error) {
              console.warn('Failed to clear Gemini API key:', sanitizeLogObject(error));
              Alert.alert('削除失敗', 'Gemini API キーの削除に失敗しました。');
            } finally {
              setGeminiActionState('idle');
            }
          },
        },
      ]
    );
  }, []);

  return {
    geminiEnabled: geminiConfigStatus.enabled,
    geminiHasApiKey: geminiConfigStatus.hasApiKey,
    geminiMaskedApiKey: geminiConfigStatus.maskedApiKey,
    geminiConfigLoading,
    geminiActionState,
    geminiApiKeyInput,
    setGeminiApiKeyInput,
    loadGeminiConfig,
    handleToggleGeminiAssist,
    handleSaveGeminiApiKey,
    handleClearGeminiApiKey,
  };
}
