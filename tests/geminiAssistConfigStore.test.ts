import { Platform } from 'react-native';
import { openDatabaseSync } from 'expo-sqlite';
import { DEFAULT_GEMINI_MODEL_ID } from '../src/ai/mealInputAssist/geminiConfig';
import {
  GEMINI_CONFIG_DB_NAME,
  GEMINI_CONFIG_DB_SCHEMA_VERSION,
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

  it('starts disabled with no API key and default model ID, rejecting enabling without a saved key', async () => {
    expect(await geminiAssistConfigStore.getStatus()).toEqual({
      enabled: false,
      hasApiKey: false,
      maskedApiKey: null,
      modelId: DEFAULT_GEMINI_MODEL_ID,
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(false);

    await expect(geminiAssistConfigStore.setEnabled(true)).rejects.toThrow(
      '先に Gemini API キーを保存してください。'
    );
  });

  it('validates, stores, masks, toggles, updates modelId, and clears the API key without touching AppSettingsService', async () => {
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
      modelId: DEFAULT_GEMINI_MODEL_ID,
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(false);

    const afterEnable = await geminiAssistConfigStore.setEnabled(true);
    expect(afterEnable).toEqual({
      enabled: true,
      hasApiKey: true,
      maskedApiKey: '••••••••9876',
      modelId: DEFAULT_GEMINI_MODEL_ID,
    });
    expect(await geminiAssistConfigStore.isReadyForInference()).toBe(true);

    await expect(geminiAssistConfigStore.setModelId('   ')).rejects.toThrow(
      'モデル ID を入力してください。'
    );
    await expect(geminiAssistConfigStore.setModelId('gemini flash')).rejects.toThrow(
      'モデル ID に空白や改行を含めないでください。'
    );
    await expect(geminiAssistConfigStore.setModelId('models/bad?key=1')).rejects.toThrow(
      'モデル ID に使用できない記号が含まれています。'
    );

    const afterModelChange = await geminiAssistConfigStore.setModelId('  gemini-4-hydrogen  ');
    expect(afterModelChange).toEqual({
      enabled: true,
      hasApiKey: true,
      maskedApiKey: '••••••••9876',
      modelId: 'gemini-4-hydrogen',
    });
    expect(await geminiAssistConfigStore.getConfig()).toEqual({
      enabled: true,
      apiKey: 'AIzaSyTestKeyValue9876',
      modelId: 'gemini-4-hydrogen',
    });

    const afterClear = await geminiAssistConfigStore.clearApiKey();
    expect(afterClear).toEqual({
      enabled: false,
      hasApiKey: false,
      maskedApiKey: null,
      modelId: 'gemini-4-hydrogen',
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

  it('persists config in dedicated DiningMemoryGeminiConfig.db on native platforms and migrates v1 rows cleanly', async () => {
    Platform.OS = 'android';
    const state: {
      row: {
        id: number;
        enabled: number;
        api_key: string | null;
        model_id?: string | null;
        updated_at: number;
      } | null;
    } = { row: null };

    const mockDb = {
      getFirstSync: jest.fn(() => ({ user_version: 0 })),
      getAllSync: jest.fn(() => [
        { name: 'id' },
        { name: 'enabled' },
        { name: 'api_key' },
        { name: 'model_id' },
        { name: 'updated_at' },
      ]),
      execSync: jest.fn(),
      getFirstAsync: jest.fn(async () => state.row),
      runAsync: jest.fn(
        async (
          _sql: string,
          id: number,
          enabled: number,
          apiKey: string | null,
          modelId: string,
          updatedAt: number
        ) => {
          state.row = { id, enabled, api_key: apiKey, model_id: modelId, updated_at: updatedAt };
        }
      ),
    };
    (openDatabaseSync as jest.Mock).mockReturnValue(mockDb);

    await geminiAssistConfigStore.setApiKey('AIzaSyNativeTestKey4321');
    const enabledStatus = await geminiAssistConfigStore.setEnabled(true);
    const modelStatus = await geminiAssistConfigStore.setModelId('gemma-4-31b-it');

    expect(openDatabaseSync).toHaveBeenCalledWith(GEMINI_CONFIG_DB_NAME);
    expect(mockDb.execSync).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS gemini_assist_config')
    );
    expect(mockDb.execSync).toHaveBeenCalledWith(
      `PRAGMA user_version = ${GEMINI_CONFIG_DB_SCHEMA_VERSION}`
    );
    expect(enabledStatus).toEqual({
      enabled: true,
      hasApiKey: true,
      maskedApiKey: '••••••••4321',
      modelId: DEFAULT_GEMINI_MODEL_ID,
    });
    expect(modelStatus).toEqual({
      enabled: true,
      hasApiKey: true,
      maskedApiKey: '••••••••4321',
      modelId: 'gemma-4-31b-it',
    });

    await geminiAssistConfigStore.clearApiKey();
    expect(state.row?.enabled).toBe(0);
    expect(state.row?.api_key).toBeNull();
    expect(state.row?.model_id).toBe('gemma-4-31b-it');

    // Verify v1 -> v2 migration preserves existing key/toggle and defaults modelId to Flash-Lite latest
    resetGeminiAssistConfigForTesting();
    state.row = {
      id: 1,
      enabled: 1,
      api_key: 'AIzaSyExistingV1Key1234',
      updated_at: 1733800000000,
    };
    const mockV1Db = {
      getFirstSync: jest.fn(() => ({ user_version: 1 })),
      getAllSync: jest.fn(() => [{ name: 'id' }, { name: 'enabled' }, { name: 'api_key' }]),
      execSync: jest.fn(),
      getFirstAsync: jest.fn(async () => state.row),
      runAsync: mockDb.runAsync,
    };
    (openDatabaseSync as jest.Mock).mockReturnValue(mockV1Db);

    const migratedConfig = await geminiAssistConfigStore.getConfig();
    expect(mockV1Db.execSync).toHaveBeenCalledWith(
      expect.stringContaining('ALTER TABLE gemini_assist_config ADD COLUMN model_id')
    );
    expect(migratedConfig).toEqual({
      enabled: true,
      apiKey: 'AIzaSyExistingV1Key1234',
      modelId: DEFAULT_GEMINI_MODEL_ID,
    });
  });
});
