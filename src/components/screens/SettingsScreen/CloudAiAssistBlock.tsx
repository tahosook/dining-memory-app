import React, { useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { formatGeminiModelShortName, type GeminiPresetModelId } from '../../../ai/mealInputAssist';
import { Colors } from '../../../constants/Colors';
import type { AiAssistState, GeminiActionState } from '../../../hooks/settings';
import { GeminiModelSelector } from './GeminiModelSelector';
import { settingsStyles } from './settingsStyles';

function resolveCloudStatusBadge({
  aiAssistState,
  aiInputAssistEnabled,
  geminiConfigLoading,
  geminiHasApiKey,
  geminiEnabled,
  geminiModelId,
}: {
  aiAssistState: AiAssistState;
  aiInputAssistEnabled: boolean;
  geminiConfigLoading: boolean;
  geminiHasApiKey: boolean;
  geminiEnabled: boolean;
  geminiModelId: string;
}) {
  if (geminiConfigLoading || aiAssistState === 'checking') {
    return { label: '確認中', style: settingsStyles.runtimeStatusBadgeLoading };
  }
  if (aiAssistState !== 'ready') {
    return { label: '利用不可', style: settingsStyles.runtimeStatusBadgeUnavailable };
  }
  if (!geminiHasApiKey) {
    return { label: '未設定', style: settingsStyles.runtimeStatusBadgeNeutral };
  }
  if (!geminiEnabled) {
    return { label: 'オフ', style: settingsStyles.runtimeStatusBadgeNeutral };
  }
  if (!aiInputAssistEnabled) {
    return { label: '停止中', style: settingsStyles.runtimeStatusBadgeWarning };
  }
  return {
    label: `オン（${formatGeminiModelShortName(geminiModelId)}）`,
    style: settingsStyles.runtimeStatusBadgeReady,
  };
}

function resolveCloudToggleHint({
  aiAssistState,
  aiInputAssistEnabled,
  geminiConfigLoading,
  geminiHasApiKey,
}: {
  aiAssistState: AiAssistState;
  aiInputAssistEnabled: boolean;
  geminiConfigLoading: boolean;
  geminiHasApiKey: boolean;
}): string {
  if (aiAssistState === 'checking' || geminiConfigLoading) {
    return '設定を確認しています。';
  }
  if (aiAssistState !== 'ready') {
    return '端末内AIが利用可能なビルドで有効にできます。';
  }
  if (!geminiHasApiKey) {
    return '先に API キーを登録するとオンにできます。';
  }
  if (!aiInputAssistEnabled) {
    return '上の「AI入力補助を使う」をオンにすると利用できます。';
  }
  return 'オン時のみ撮影・編集でクラウド候補を取得します。';
}

/**
 * Renders the optional cloud AI candidate block (API key -> enable toggle -> model selector).
 */
export function CloudAiAssistBlock({
  aiAssistState,
  aiInputAssistEnabled,
  geminiEnabled,
  geminiHasApiKey,
  geminiMaskedApiKey,
  geminiModelId,
  geminiConfigLoading,
  geminiActionState,
  geminiApiKeyInput,
  geminiCustomModelInput,
  geminiCustomModelSelected,
  onChangeGeminiApiKeyInput,
  onToggleGeminiAssist,
  onSaveGeminiApiKey,
  onSelectGeminiModelPreset,
  onSelectGeminiCustomModel,
  onChangeGeminiCustomModelInput,
  onSaveGeminiCustomModel,
  onClearGeminiApiKey,
}: {
  aiAssistState: AiAssistState;
  aiInputAssistEnabled: boolean;
  geminiEnabled: boolean;
  geminiHasApiKey: boolean;
  geminiMaskedApiKey: string | null;
  geminiModelId: string;
  geminiConfigLoading: boolean;
  geminiActionState: GeminiActionState;
  geminiApiKeyInput: string;
  geminiCustomModelInput: string;
  geminiCustomModelSelected: boolean;
  onChangeGeminiApiKeyInput: (value: string) => void;
  onToggleGeminiAssist: (nextValue: boolean) => void;
  onSaveGeminiApiKey: () => Promise<boolean>;
  onSelectGeminiModelPreset: (modelId: GeminiPresetModelId) => void;
  onSelectGeminiCustomModel: () => void;
  onChangeGeminiCustomModelInput: (value: string) => void;
  onSaveGeminiCustomModel: () => void;
  onClearGeminiApiKey: () => void;
}) {
  const [isEditingApiKey, setIsEditingApiKey] = useState(false);

  const geminiBusy = geminiActionState !== 'idle';
  const showApiKeyForm = !geminiConfigLoading && (!geminiHasApiKey || isEditingApiKey);
  const canSaveGeminiKey =
    !geminiConfigLoading && !geminiBusy && geminiApiKeyInput.trim().length > 0;
  const canToggleGemini =
    aiAssistState === 'ready' &&
    aiInputAssistEnabled &&
    geminiHasApiKey &&
    !geminiConfigLoading &&
    !geminiBusy;

  const statusBadge = resolveCloudStatusBadge({
    aiAssistState,
    aiInputAssistEnabled,
    geminiConfigLoading,
    geminiHasApiKey,
    geminiEnabled,
    geminiModelId,
  });
  const toggleHint = resolveCloudToggleHint({
    aiAssistState,
    aiInputAssistEnabled,
    geminiConfigLoading,
    geminiHasApiKey,
  });

  const handleSavePress = async () => {
    const saved = await onSaveGeminiApiKey();
    if (saved) {
      setIsEditingApiKey(false);
    }
  };

  const handleCancelEdit = () => {
    onChangeGeminiApiKeyInput('');
    setIsEditingApiKey(false);
  };

  return (
    <View style={localStyles.block} testID="gemini-assist-section">
      <View style={localStyles.headerRow}>
        <Text style={localStyles.sectionTitle}>クラウドAI候補（任意）</Text>
        <View
          style={[settingsStyles.runtimeStatusBadge, statusBadge.style, localStyles.statusBadge]}
        >
          <Text
            style={settingsStyles.runtimeStatusBadgeText}
            numberOfLines={1}
            testID="gemini-status-badge"
          >
            {statusBadge.label}
          </Text>
        </View>
      </View>

      <Text style={localStyles.description}>
        メインの「AI入力補助を使う」がオンのとき、ローカル3モデルに加えてクラウドAIの判定を4つ目の候補として並べます。オン時のみ
        EXIF（位置情報等）を除去した縮小写真を Google Gemini API
        へ送信し、メモや位置情報は送信しません。API キーとこの設定はバックアップ ZIP に含めません。
      </Text>

      <View style={localStyles.stepBlock}>
        <Text style={localStyles.stepLabel}>1. API キー</Text>
        <Text style={settingsStyles.metaText} testID="gemini-api-key-status">
          {geminiConfigLoading
            ? 'Gemini 設定を確認しています...'
            : geminiHasApiKey
              ? `API キー: 登録済み（${geminiMaskedApiKey ?? '••••••••'}）`
              : 'API キー: 未登録'}
        </Text>

        {!geminiConfigLoading && geminiHasApiKey && !isEditingApiKey ? (
          <View style={localStyles.keyActionsRow}>
            <TouchableOpacity
              style={[
                settingsStyles.secondaryButton,
                localStyles.keyActionButton,
                geminiBusy ? settingsStyles.actionButtonDisabled : null,
              ]}
              onPress={() => setIsEditingApiKey(true)}
              disabled={geminiBusy}
              testID="edit-gemini-api-key-button"
              accessibilityRole="button"
              accessibilityLabel="API キーを変更"
              accessibilityState={{ disabled: geminiBusy }}
            >
              <Text style={settingsStyles.secondaryButtonText}>変更</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                settingsStyles.dangerOutlineButton,
                localStyles.keyActionButton,
                localStyles.compactDangerButton,
                geminiBusy ? settingsStyles.actionButtonDisabled : null,
              ]}
              onPress={onClearGeminiApiKey}
              disabled={geminiBusy}
              testID="clear-gemini-api-key-button"
              accessibilityRole="button"
              accessibilityLabel="API キーを削除"
              accessibilityState={{ disabled: geminiBusy }}
            >
              <Text style={localStyles.compactDangerButtonText}>
                {geminiActionState === 'deleting' ? '削除中...' : '削除'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {showApiKeyForm ? (
          <View style={localStyles.keyFormBlock}>
            <TextInput
              style={localStyles.apiKeyInput}
              value={geminiApiKeyInput}
              onChangeText={onChangeGeminiApiKeyInput}
              placeholder="Gemini API キーを入力 (AIza...)"
              placeholderTextColor={Colors.gray}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              editable={!geminiConfigLoading && !geminiBusy}
              testID="gemini-api-key-input"
              accessibilityLabel="Gemini API キー"
            />
            {geminiHasApiKey ? (
              <View style={localStyles.keyActionsRow}>
                <TouchableOpacity
                  style={[
                    settingsStyles.secondaryButton,
                    localStyles.keyActionButton,
                    geminiBusy ? settingsStyles.actionButtonDisabled : null,
                  ]}
                  onPress={handleCancelEdit}
                  disabled={geminiBusy}
                  testID="cancel-gemini-api-key-button"
                  accessibilityRole="button"
                  accessibilityLabel="変更をキャンセル"
                  accessibilityState={{ disabled: geminiBusy }}
                >
                  <Text style={settingsStyles.secondaryButtonText}>キャンセル</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    settingsStyles.actionButton,
                    localStyles.keyActionButton,
                    !canSaveGeminiKey ? settingsStyles.actionButtonDisabled : null,
                  ]}
                  onPress={() => {
                    void handleSavePress();
                  }}
                  disabled={!canSaveGeminiKey}
                  testID="save-gemini-api-key-button"
                  accessibilityRole="button"
                  accessibilityLabel="API キーを更新"
                  accessibilityState={{ disabled: !canSaveGeminiKey }}
                >
                  <Text style={settingsStyles.actionButtonText}>
                    {geminiActionState === 'saving' ? '保存中...' : 'API キーを更新'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={[
                  settingsStyles.actionButton,
                  !canSaveGeminiKey ? settingsStyles.actionButtonDisabled : null,
                ]}
                onPress={() => {
                  void handleSavePress();
                }}
                disabled={!canSaveGeminiKey}
                testID="save-gemini-api-key-button"
                accessibilityRole="button"
                accessibilityLabel="API キーを保存"
                accessibilityState={{ disabled: !canSaveGeminiKey }}
              >
                <Text style={settingsStyles.actionButtonText}>
                  {geminiActionState === 'saving' ? '保存中...' : 'API キーを保存'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}
      </View>

      <View style={localStyles.stepBlock}>
        <Text style={localStyles.stepLabel}>2. 候補への追加</Text>
        <View style={localStyles.settingRow}>
          <View style={localStyles.settingTextBlock}>
            <Text style={localStyles.toggleTitle}>クラウドAI（Gemini / Gemma）を候補に追加</Text>
            <Text style={localStyles.hint}>{toggleHint}</Text>
          </View>
          <Switch
            value={geminiEnabled}
            onValueChange={onToggleGeminiAssist}
            disabled={!canToggleGemini}
            testID="gemini-assist-toggle"
            accessibilityLabel="クラウドAI（Gemini / Gemma）を候補に追加"
          />
        </View>
      </View>

      <GeminiModelSelector
        selectedModelId={geminiModelId}
        customModelSelected={geminiCustomModelSelected}
        customModelInput={geminiCustomModelInput}
        disabled={geminiConfigLoading || geminiBusy}
        saving={geminiActionState === 'saving'}
        onSelectPreset={onSelectGeminiModelPreset}
        onSelectCustom={onSelectGeminiCustomModel}
        onChangeCustomInput={onChangeGeminiCustomModelInput}
        onSaveCustomModel={onSaveGeminiCustomModel}
      />
    </View>
  );
}

const localStyles = StyleSheet.create({
  block: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e2e2e2',
    paddingTop: 14,
    marginTop: 4,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionTitle: {
    fontSize: 15,
    color: Colors.text,
    fontWeight: '600',
    flexShrink: 1,
  },
  statusBadge: {
    maxWidth: '52%',
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.text,
  },
  stepBlock: {
    gap: 8,
  },
  stepLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  settingTextBlock: {
    flex: 1,
    gap: 4,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  hint: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.gray,
  },
  keyFormBlock: {
    gap: 8,
  },
  keyActionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  keyActionButton: {
    flex: 1,
  },
  compactDangerButton: {
    paddingVertical: 10,
  },
  compactDangerButtonText: {
    color: Colors.error,
    fontWeight: '700',
    fontSize: 14,
  },
  apiKeyInput: {
    borderWidth: 1,
    borderColor: '#d0d0d0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.text,
    backgroundColor: Colors.white,
  },
});
