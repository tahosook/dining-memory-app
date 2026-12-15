import { useCallback, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import {
  cleanupOrphanedDualMediaPipeModel,
  cleanupRetiredMediaPipeModels,
  getMediaPipeModelStatusForModel,
  getMediaPipeStaticImageAvailability,
  MEDIAPIPE_CLASSIFIER_MODELS,
  type MealInputAssistRuntimeAvailability,
} from '../../ai/mealInputAssist';
import { AppSettingsService } from '../../database/services/AppSettingsService';
import { sanitizeLogObject } from '../../utils/logSanitizer';

export type ModelActionState = 'idle' | 'downloading' | 'deleting';
export type AiAssistState = 'checking' | 'ready' | 'not_ready';

/**
 * Manages AI input assist enabled toggle and MediaPipe static-image runtime availability
 * for SettingsScreen.
 */
export function useSettingsAiInputAssist() {
  const [aiInputAssistEnabled, setAiInputAssistEnabled] = useState(false);
  const [aiInputAssistLoading, setAiInputAssistLoading] = useState(true);
  const [mediaPipeRuntimeAvailability, setMediaPipeRuntimeAvailability] =
    useState<MealInputAssistRuntimeAvailability | null>(null);
  const [localAiRuntimeStatusLoading, setLocalAiRuntimeStatusLoading] = useState(true);

  const loadAiInputAssistSetting = useCallback(async () => {
    setAiInputAssistLoading(true);

    try {
      const nextEnabled = await AppSettingsService.getAiInputAssistEnabled();
      setAiInputAssistEnabled(nextEnabled);
    } catch (error) {
      console.error('Failed to load AI input assist setting:', sanitizeLogObject(error));
      setAiInputAssistEnabled(false);
    } finally {
      setAiInputAssistLoading(false);
    }
  }, []);

  const loadLocalAiRuntimeStatus = useCallback(async () => {
    setLocalAiRuntimeStatusLoading(true);

    try {
      await AppSettingsService.migrateLegacyMediaPipeModelSettings().catch(() => false);
      await cleanupRetiredMediaPipeModels().catch(() => {});

      const nextMediaPipeAvailability = await getMediaPipeStaticImageAvailability().catch(
        () => null
      );
      setMediaPipeRuntimeAvailability(nextMediaPipeAvailability);

      if (MEDIAPIPE_CLASSIFIER_MODELS.personal_dual_dish?.isDual) {
        const dualModelStatus = await getMediaPipeModelStatusForModel('personal_dual_dish').catch(
          () => null
        );
        if (dualModelStatus?.isOrphanedPartialFiles) {
          await cleanupOrphanedDualMediaPipeModel('personal_dual_dish').catch(() => {});
        }
      }
    } catch (error) {
      console.error('Failed to load local AI runtime status:', sanitizeLogObject(error));
      setMediaPipeRuntimeAvailability(null);
    } finally {
      setLocalAiRuntimeStatusLoading(false);
    }
  }, []);

  const reloadLocalAiSection = useCallback(async () => {
    await loadLocalAiRuntimeStatus();
  }, [loadLocalAiRuntimeStatus]);

  const handleAiInputAssistToggle = useCallback(async (nextValue: boolean) => {
    setAiInputAssistEnabled(nextValue);

    try {
      await AppSettingsService.setAiInputAssistEnabled(nextValue);
    } catch (error) {
      console.error('Failed to save AI input assist setting:', sanitizeLogObject(error));
      setAiInputAssistEnabled(current => !current);
      Alert.alert(
        '設定を保存できませんでした',
        'AI入力補助の設定を保存できませんでした。もう一度お試しください。'
      );
    }
  }, []);

  const runtimeReady = mediaPipeRuntimeAvailability?.kind === 'ready';

  const aiAssistState: AiAssistState = useMemo(() => {
    if (localAiRuntimeStatusLoading) {
      return 'checking';
    }
    return runtimeReady ? 'ready' : 'not_ready';
  }, [localAiRuntimeStatusLoading, runtimeReady]);

  const aiAssistSwitchDisabled = aiInputAssistLoading || !runtimeReady;
  const aiAssistDisabledReason =
    aiAssistState === 'checking'
      ? '状態を確認しています。'
      : !runtimeReady
        ? ((mediaPipeRuntimeAvailability?.kind === 'unavailable'
            ? mediaPipeRuntimeAvailability.reason
            : null) ?? 'この端末ではまだ利用できません。')
        : null;

  return {
    aiInputAssistEnabled,
    aiAssistSwitchDisabled,
    aiAssistState,
    aiAssistDisabledReason,
    loadAiInputAssistSetting,
    loadLocalAiRuntimeStatus,
    reloadLocalAiSection,
    handleAiInputAssistToggle,
  };
}
