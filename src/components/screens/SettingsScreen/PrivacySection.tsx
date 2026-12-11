import React from 'react';
import { Text } from 'react-native';
import { SettingsSection } from './SettingsSection';
import { settingsStyles } from './settingsStyles';

export function PrivacySection() {
  return (
    <SettingsSection title="プライバシー">
      <Text style={settingsStyles.bodyText}>食事記録と写真は端末内中心で扱います。</Text>
      <Text style={settingsStyles.bodyText}>
        自動的な外部送信はしない設計です。Records
        詳細などからユーザーが明示的に共有した場合のみ、外部アプリに渡ります。
      </Text>
      <Text style={settingsStyles.bodyText}>
        既定のAI入力補助は端末内のみで動作し写真を外部送信しません（モデルダウンロード時のみ通信）。設定で任意オプションの
        Gemini（Flash-Lite）を有効にした場合のみ、EXIFを除去した縮小写真を Gemini API へ送信します。
      </Text>
    </SettingsSection>
  );
}
