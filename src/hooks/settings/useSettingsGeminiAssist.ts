import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import {
  DEFAULT_GEMINI_MODEL_ID,
  isPresetGeminiModelId,
  normalizeGeminiModelId,
} from '../../ai/mealInputAssist';
import {
  geminiAssistConfigStore,
  type GeminiAssistConfigStatus,
} from '../../database/services/geminiAssistConfigStore';
import { sanitizeLogObject } from '../../utils/logSanitizer';

export type GeminiActionState = 'idle' | 'saving' | 'deleting';

/**
 * Manages Gemini cloud model opt-in toggle, model selection, and API key configuration for SettingsScreen.
 */
export function useSettingsGeminiAssist() {
  const [geminiConfigStatus, setGeminiConfigStatus] = useState<GeminiAssistConfigStatus>({
    enabled: false,
    hasApiKey: false,
    maskedApiKey: null,
    modelId: DEFAULT_GEMINI_MODEL_ID,
  });
  const [geminiConfigLoading, setGeminiConfigLoading] = useState(true);
  const [geminiActionState, setGeminiActionState] = useState<GeminiActionState>('idle');
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState('');
  const [geminiCustomModelInput, setGeminiCustomModelInput] = useState('');
  const [geminiCustomModelSelected, setGeminiCustomModelSelected] = useState(false);

  const syncModelInputFromStatus = useCallback((status: GeminiAssistConfigStatus) => {
    const resolvedModelId = normalizeGeminiModelId(status.modelId);
    const normalizedStatus: GeminiAssistConfigStatus = {
      ...status,
      modelId: resolvedModelId,
    };
    setGeminiConfigStatus(normalizedStatus);
    if (isPresetGeminiModelId(resolvedModelId)) {
      setGeminiCustomModelSelected(false);
    } else {
      setGeminiCustomModelSelected(true);
      setGeminiCustomModelInput(resolvedModelId);
    }
  }, []);

  const loadGeminiConfig = useCallback(async () => {
    setGeminiConfigLoading(true);
    try {
      const status = await geminiAssistConfigStore.getStatus();
      syncModelInputFromStatus(status);
    } catch (error) {
      console.warn('Failed to load Gemini assist configuration:', sanitizeLogObject(error));
    } finally {
      setGeminiConfigLoading(false);
    }
  }, [syncModelInputFromStatus]);

  const handleToggleGeminiAssist = useCallback(
    async (nextValue: boolean) => {
      setGeminiActionState('saving');
      try {
        const nextStatus = await geminiAssistConfigStore.setEnabled(nextValue);
        syncModelInputFromStatus(nextStatus);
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
    },
    [syncModelInputFromStatus]
  );

  const handleSaveGeminiApiKey = useCallback(async (): Promise<boolean> => {
    setGeminiActionState('saving');
    try {
      const nextStatus = await geminiAssistConfigStore.setApiKey(geminiApiKeyInput);
      syncModelInputFromStatus(nextStatus);
      setGeminiApiKeyInput('');
      Alert.alert('保存完了', 'Gemini API キーを端末内に保存しました。');
      return true;
    } catch (error) {
      console.warn('Failed to save Gemini API key:', sanitizeLogObject(error));
      const message =
        error instanceof Error && error.message ? error.message : 'API キーの保存に失敗しました。';
      Alert.alert('保存できません', message);
      return false;
    } finally {
      setGeminiActionState('idle');
    }
  }, [geminiApiKeyInput, syncModelInputFromStatus]);

  const handleSelectGeminiModelPreset = useCallback(
    async (modelId: string) => {
      const prevCustomSelected = geminiCustomModelSelected;
      setGeminiCustomModelSelected(false);
      setGeminiActionState('saving');
      try {
        const nextStatus = await geminiAssistConfigStore.setModelId(modelId);
        syncModelInputFromStatus(nextStatus);
      } catch (error) {
        setGeminiCustomModelSelected(prevCustomSelected);
        console.warn('Failed to update Gemini model selection:', sanitizeLogObject(error));
        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Gemini モデルの変更に失敗しました。';
        Alert.alert('設定を更新できません', message);
      } finally {
        setGeminiActionState('idle');
      }
    },
    [geminiCustomModelSelected, syncModelInputFromStatus]
  );

  const handleSelectGeminiCustomModel = useCallback(() => {
    setGeminiCustomModelSelected(true);
    setGeminiCustomModelInput(current => {
      if (current.trim()) {
        return current;
      }
      return isPresetGeminiModelId(geminiConfigStatus.modelId) ? '' : geminiConfigStatus.modelId;
    });
  }, [geminiConfigStatus.modelId]);

  const handleSaveGeminiCustomModel = useCallback(async () => {
    setGeminiActionState('saving');
    try {
      const nextStatus = await geminiAssistConfigStore.setModelId(geminiCustomModelInput);
      syncModelInputFromStatus(nextStatus);
      Alert.alert('保存完了', 'Gemini モデル設定を端末内に保存しました。');
    } catch (error) {
      console.warn('Failed to save custom Gemini model ID:', sanitizeLogObject(error));
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'モデル ID の保存に失敗しました。';
      Alert.alert('保存できません', message);
    } finally {
      setGeminiActionState('idle');
    }
  }, [geminiCustomModelInput, syncModelInputFromStatus]);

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
              syncModelInputFromStatus(nextStatus);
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
  }, [syncModelInputFromStatus]);

  return {
    geminiEnabled: geminiConfigStatus.enabled,
    geminiHasApiKey: geminiConfigStatus.hasApiKey,
    geminiMaskedApiKey: geminiConfigStatus.maskedApiKey,
    geminiModelId: normalizeGeminiModelId(geminiConfigStatus.modelId),
    geminiConfigLoading,
    geminiActionState,
    geminiApiKeyInput,
    setGeminiApiKeyInput,
    geminiCustomModelInput,
    setGeminiCustomModelInput,
    geminiCustomModelSelected,
    loadGeminiConfig,
    handleToggleGeminiAssist,
    handleSaveGeminiApiKey,
    handleSelectGeminiModelPreset,
    handleSelectGeminiCustomModel,
    handleSaveGeminiCustomModel,
    handleClearGeminiApiKey,
  };
}
