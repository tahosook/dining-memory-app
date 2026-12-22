import {
  buildAiAssistDescription,
  formatAiAssistStateLabel,
  formatModelStatusLabel,
} from '../src/components/screens/SettingsScreen/settingsFormatters';

describe('settingsFormatters', () => {
  test('formatModelStatusLabel maps status kinds to Japanese labels', () => {
    expect(formatModelStatusLabel('ready')).toBe('利用可能');
    expect(formatModelStatusLabel('error')).toBe('エラー');
    expect(formatModelStatusLabel('downloading')).toBe('ダウンロード中');
    expect(formatModelStatusLabel('not_installed')).toBe('未導入');
  });

  test('formatAiAssistStateLabel and buildAiAssistDescription map all AI assist states', () => {
    expect(formatAiAssistStateLabel('checking')).toBe('確認中');
    expect(formatAiAssistStateLabel('ready')).toBe('利用可能');
    expect(formatAiAssistStateLabel('not_ready')).toBe('未準備');

    expect(buildAiAssistDescription('checking')).toContain('確認');
    expect(buildAiAssistDescription('ready')).toContain('外部送信しません');
    expect(buildAiAssistDescription('ready')).toContain('詳細編集');
    expect(buildAiAssistDescription('not_ready')).toContain('利用できません');
  });
});
