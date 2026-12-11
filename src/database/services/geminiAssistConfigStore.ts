import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import {
  DEFAULT_GEMINI_MODEL_ID,
  normalizeGeminiModelId,
  validateGeminiModelIdInput,
} from '../../ai/mealInputAssist/geminiConfig';

export const GEMINI_CONFIG_DB_NAME = 'DiningMemoryGeminiConfig.db';
export const GEMINI_CONFIG_DB_SCHEMA_VERSION = 2;

const GEMINI_CONFIG_ROW_ID = 1;

const GEMINI_CONFIG_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS gemini_assist_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    api_key TEXT,
    model_id TEXT NOT NULL DEFAULT '${DEFAULT_GEMINI_MODEL_ID}',
    updated_at INTEGER NOT NULL
  );
`;

export interface GeminiAssistConfig {
  enabled: boolean;
  apiKey: string | null;
  modelId: string;
}

export interface GeminiAssistConfigStatus {
  enabled: boolean;
  hasApiKey: boolean;
  maskedApiKey: string | null;
  modelId: string;
}

export interface GeminiAssistConfigStore {
  getConfig: () => Promise<GeminiAssistConfig>;
  getStatus: () => Promise<GeminiAssistConfigStatus>;
  setEnabled: (enabled: boolean) => Promise<GeminiAssistConfigStatus>;
  setApiKey: (rawApiKey: string) => Promise<GeminiAssistConfigStatus>;
  setModelId: (rawModelId: string) => Promise<GeminiAssistConfigStatus>;
  clearApiKey: () => Promise<GeminiAssistConfigStatus>;
  isReadyForInference: () => Promise<boolean>;
}

interface PersistedGeminiConfigRow {
  id: number;
  enabled: number;
  api_key: string | null;
  model_id?: string | null;
  updated_at: number;
}

let configDb: SQLiteDatabase | null = null;
let configInitialized = false;
let configInitPromise: Promise<void> | null = null;
let configWriteQueue: Promise<void> = Promise.resolve();
let memoryConfig: GeminiAssistConfig = {
  enabled: false,
  apiKey: null,
  modelId: DEFAULT_GEMINI_MODEL_ID,
};

function isNativeRuntime(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function enqueueConfigWrite<T>(operation: () => Promise<T>): Promise<T> {
  const queued = configWriteQueue.then(operation, operation);
  configWriteQueue = queued.then(
    () => undefined,
    () => undefined
  );
  return queued;
}

function ensureGeminiConfigDatabaseHandle(): SQLiteDatabase {
  if (!configDb) {
    configDb = openDatabaseSync(GEMINI_CONFIG_DB_NAME);
  }
  return configDb;
}

function ensureModelIdColumnExists(db: SQLiteDatabase): void {
  if (typeof db.getAllSync === 'function') {
    const columns = db.getAllSync<{ name: string }>('PRAGMA table_info(gemini_assist_config)');
    if (columns.some(col => col.name === 'model_id')) {
      return;
    }
  }
  try {
    db.execSync(
      `ALTER TABLE gemini_assist_config ADD COLUMN model_id TEXT NOT NULL DEFAULT '${DEFAULT_GEMINI_MODEL_ID}';`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    if (!message.includes('duplicate column name')) {
      throw error;
    }
  }
}

async function initializeGeminiConfigDb(): Promise<void> {
  if (configInitialized) {
    return;
  }

  if (!isNativeRuntime()) {
    configInitialized = true;
    return;
  }

  if (configInitPromise) {
    return configInitPromise;
  }

  configInitPromise = (async () => {
    const db = ensureGeminiConfigDatabaseHandle();
    const versionRow = db.getFirstSync<{ user_version: number }>('PRAGMA user_version');
    const currentVersion = versionRow?.user_version ?? 0;

    db.execSync(GEMINI_CONFIG_TABLE_SQL);
    if (currentVersion > 0 && currentVersion < 2) {
      ensureModelIdColumnExists(db);
    }
    if (currentVersion < GEMINI_CONFIG_DB_SCHEMA_VERSION) {
      db.execSync(`PRAGMA user_version = ${GEMINI_CONFIG_DB_SCHEMA_VERSION}`);
    }
    configInitialized = true;
  })().finally(() => {
    configInitPromise = null;
  });

  return configInitPromise;
}

function normalizeStoredApiKey(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeInputApiKey(rawApiKey: string): string {
  const trimmed = rawApiKey.trim();
  if (!trimmed) {
    throw new Error('API キーを入力してください。');
  }
  if (/\s/.test(trimmed)) {
    throw new Error('API キーに空白や改行を含めないでください。');
  }
  return trimmed;
}

/** Masks an API key for display so only its presence and trailing 4 characters are shown. */
export function maskGeminiApiKey(apiKey: string | null | undefined): string | null {
  const normalized = normalizeStoredApiKey(apiKey);
  if (!normalized) {
    return null;
  }
  if (normalized.length < 8) {
    return '••••••••';
  }
  return `••••••••${normalized.slice(-4)}`;
}

function toConfigStatus(config: GeminiAssistConfig): GeminiAssistConfigStatus {
  const apiKey = normalizeStoredApiKey(config.apiKey);
  const hasApiKey = Boolean(apiKey);
  return {
    enabled: hasApiKey && config.enabled,
    hasApiKey,
    maskedApiKey: maskGeminiApiKey(apiKey),
    modelId: normalizeGeminiModelId(config.modelId),
  };
}

async function readConfigRow(): Promise<GeminiAssistConfig> {
  await initializeGeminiConfigDb();

  if (!isNativeRuntime()) {
    const apiKey = normalizeStoredApiKey(memoryConfig.apiKey);
    return {
      enabled: Boolean(apiKey) && memoryConfig.enabled,
      apiKey,
      modelId: normalizeGeminiModelId(memoryConfig.modelId),
    };
  }

  const db = ensureGeminiConfigDatabaseHandle();
  const row = await db.getFirstAsync<PersistedGeminiConfigRow>(
    'SELECT id, enabled, api_key, model_id, updated_at FROM gemini_assist_config WHERE id = ?',
    GEMINI_CONFIG_ROW_ID
  );
  const apiKey = normalizeStoredApiKey(row?.api_key);
  return {
    enabled: Boolean(apiKey) && row?.enabled === 1,
    apiKey,
    modelId: normalizeGeminiModelId(row?.model_id),
  };
}

async function writeConfigRow(nextConfig: GeminiAssistConfig): Promise<GeminiAssistConfig> {
  await initializeGeminiConfigDb();
  const apiKey = normalizeStoredApiKey(nextConfig.apiKey);
  const normalized: GeminiAssistConfig = {
    enabled: Boolean(apiKey) && nextConfig.enabled,
    apiKey,
    modelId: normalizeGeminiModelId(nextConfig.modelId),
  };

  if (!isNativeRuntime()) {
    memoryConfig = normalized;
    return normalized;
  }

  const db = ensureGeminiConfigDatabaseHandle();
  const updatedAt = Date.now();
  await db.runAsync(
    `INSERT INTO gemini_assist_config (id, enabled, api_key, model_id, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       enabled = excluded.enabled,
       api_key = excluded.api_key,
       model_id = excluded.model_id,
       updated_at = excluded.updated_at`,
    GEMINI_CONFIG_ROW_ID,
    normalized.enabled ? 1 : 0,
    normalized.apiKey,
    normalized.modelId,
    updatedAt
  );
  return normalized;
}

/** Resets in-memory and cached SQLite state for unit tests. */
export function resetGeminiAssistConfigForTesting(): void {
  configDb = null;
  configInitialized = false;
  configInitPromise = null;
  configWriteQueue = Promise.resolve();
  memoryConfig = {
    enabled: false,
    apiKey: null,
    modelId: DEFAULT_GEMINI_MODEL_ID,
  };
}

/**
 * Isolated configuration repository for Gemini cloud model opt-in, model selection, and API key persistence.
 * Stored in `DiningMemoryGeminiConfig.db` so `DiningMemory.db` and `BackupService` never export credentials.
 */
export const geminiAssistConfigStore: GeminiAssistConfigStore = {
  async getConfig(): Promise<GeminiAssistConfig> {
    return readConfigRow();
  },

  async getStatus(): Promise<GeminiAssistConfigStatus> {
    const config = await readConfigRow();
    return toConfigStatus(config);
  },

  async setEnabled(enabled: boolean): Promise<GeminiAssistConfigStatus> {
    return enqueueConfigWrite(async () => {
      const current = await readConfigRow();
      if (enabled && !current.apiKey) {
        throw new Error('先に Gemini API キーを保存してください。');
      }
      const saved = await writeConfigRow({
        enabled,
        apiKey: current.apiKey,
        modelId: current.modelId,
      });
      return toConfigStatus(saved);
    });
  },

  async setApiKey(rawApiKey: string): Promise<GeminiAssistConfigStatus> {
    const normalizedKey = normalizeInputApiKey(rawApiKey);
    return enqueueConfigWrite(async () => {
      const current = await readConfigRow();
      const saved = await writeConfigRow({
        enabled: current.enabled,
        apiKey: normalizedKey,
        modelId: current.modelId,
      });
      return toConfigStatus(saved);
    });
  },

  async setModelId(rawModelId: string): Promise<GeminiAssistConfigStatus> {
    const normalizedModelId = validateGeminiModelIdInput(rawModelId);
    return enqueueConfigWrite(async () => {
      const current = await readConfigRow();
      const saved = await writeConfigRow({
        enabled: current.enabled,
        apiKey: current.apiKey,
        modelId: normalizedModelId,
      });
      return toConfigStatus(saved);
    });
  },

  async clearApiKey(): Promise<GeminiAssistConfigStatus> {
    return enqueueConfigWrite(async () => {
      const current = await readConfigRow();
      const saved = await writeConfigRow({
        enabled: false,
        apiKey: null,
        modelId: current.modelId,
      });
      return toConfigStatus(saved);
    });
  },

  async isReadyForInference(): Promise<boolean> {
    const config = await readConfigRow();
    return Boolean(config.enabled && config.apiKey);
  },
};
