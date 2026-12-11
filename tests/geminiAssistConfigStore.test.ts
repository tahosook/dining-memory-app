import { Platform } from 'react-native';
import { openDatabaseSync } from 'expo-sqlite';
import {
  GEMINI_CONFIG_DB_NAME,
  geminiAssistConfigStore,
  maskGeminiApiKey,
  resetGeminiAssistConfigForTesting,
} from '../src/database/services/geminiAssistConfigStore';
import { getAllAppSettingsRows } from '../src/database/services/localDatabase';

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: jest.fn(),
}));

describe('geminiAssistConfigStore', () => {
  const originalPlatformOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'web';
    resetGeminiAssistConfigForTesting();
  });

  afterEach(() => {
    Platform.OS = originalPlatformOs;
    resetGeminiAssistConfigForTesting();
  });

  it('starts disabled with no API key and rejects enabling without a saved key', async () => {
    expect(await geminiAssistConfigStore.getStatus()).toEqual({
      enabled: false,
      hasApiKey: false,
      maskedApiKey: null,
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(false);

    await expect(geminiAssistConfigStore.setEnabled(true)).rejects.toThrow(
      '先に Gemini API キーを保存してください。'
    );
  });

  it('validates, stores, masks, toggles, and clears the API key without touching AppSettingsService', async () => {
    await expect(geminiAssistConfigStore.setApiKey('   ')).rejects.toThrow(
      'API キーを入力してください。'
    );
    await expect(geminiAssistConfigStore.setApiKey('AIza key with space')).rejects.toThrow(
      'API キーに空白や改行を含めないでください。'
    );

    const afterSave = await geminiAssistConfigStore.setApiKey('  AIzaSyTestKeyValue9876  ');
    expect(afterSave).toEqual({
      enabled: false,
      hasApiKey: true,
      maskedApiKey: '••••••••9876',
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(false);

    const afterEnable = await geminiAssistConfigStore.setEnabled(true);
    expect(afterEnable).toEqual({
      enabled: true,
      hasApiKey: true,
      maskedApiKey: '••••••••9876',
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(true);
    expect(await geminiAssistConfigStore.getConfig()).toEqual({
      enabled: true,
      apiKey: 'AIzaSyTestKeyValue9876',
    });

    const afterClear = await geminiAssistConfigStore.clearApiKey();
    expect(afterClear).toEqual({
      enabled: false,
      hasApiKey: false,
      maskedApiKey: null,
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(false);
    expect(await getAllAppSettingsRows()).toEqual([]);
  });

  it('masks short and empty API keys safely', () => {
    expect(maskGeminiApiKey(null)).toBeNull();
    expect(maskGeminiApiKey('   ')).toBeNull();
    expect(maskGeminiApiKey('short')).toBe('••••••••');
    expect(maskGeminiApiKey('AIzaSy123456abcd')).toBe('••••••••abcd');
  });

  it('persists config in dedicated DiningMemoryGeminiConfig.db on native platforms', async () => {
    Platform.OS = 'android';
    const state: {
      row: { id: number; enabled: number; api_key: string | null; updated_at: number } | null;
    } = { row: null };

    const mockDb = {
      getFirstSync: jest.fn(() => ({ user_version: 0 })),
      execSync: jest.fn(),
      getFirstAsync: jest.fn(async () => state.row),
      runAsync: jest.fn(
        async (
          _sql: string,
          id: number,
          enabled: number,
          apiKey: string | null,
          updatedAt: number
        ) => {
          state.row = { id, enabled, api_key: apiKey, updated_at: updatedAt };
        }
      ),
    };
    (openDatabaseSync as jest.Mock).mockReturnValue(mockDb);

    await geminiAssistConfigStore.setApiKey('AIzaSyNativeTestKey4321');
    const enabledStatus = await geminiAssistConfigStore.setEnabled(true);

    expect(openDatabaseSync).toHaveBeenCalledWith(GEMINI_CONFIG_DB_NAME);
    expect(mockDb.execSync).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS gemini_assist_config')
    );
    expect(enabledStatus).toEqual({
      enabled: true,
      hasApiKey: true,
      maskedApiKey: '••••••••4321',
    });

    await geminiAssistConfigStore.clearApiKey();
    expect(state.row?.enabled).toBe(0);
    expect(state.row?.api_key).toBeNull();
  });
});
