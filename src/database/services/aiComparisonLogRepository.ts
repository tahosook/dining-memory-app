import * as Crypto from 'expo-crypto';
import { cacheDirectory, writeAsStringAsync } from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import {
  AI_COMPARISON_LOG_SCHEMA_VERSION,
  buildAiComparisonLogRecord,
  type AiComparisonCaptureSource,
  type AiComparisonLogRecord,
  type AiComparisonRecordOrigin,
  type AiComparisonSelectionOutcome,
} from '../../domain/ai/aiComparisonOutcome';
import { ensureTrailingSlash } from '../../domain/backup';
import type { CaptureReviewState } from '../../hooks/cameraCapture/captureReviewState';
import type { MultiModelComparisonSnapshot } from '../../hooks/cameraCapture/useMultiModelCaptureAssist';
import { sanitizeLogObject } from '../../utils/logSanitizer';

const AI_COMPARISON_DB_NAME = 'DiningMemoryAiComparison.db';
export const AI_COMPARISON_DB_SCHEMA_VERSION = 1;

const AI_COMPARISON_LOGS_MEAL_ID_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_ai_comparison_logs_meal_id ON ai_model_comparison_logs(meal_id);';

const AI_COMPARISON_LOGS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ai_model_comparison_logs (
    id TEXT PRIMARY KEY NOT NULL,
    schema_version INTEGER NOT NULL,
    recorded_at INTEGER NOT NULL,
    meal_id TEXT NOT NULL,
    capture_source TEXT NOT NULL,
    selection_outcome TEXT NOT NULL,
    adopted_model_id TEXT,
    payload_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ai_comparison_logs_recorded_at ON ai_model_comparison_logs(recorded_at);
  ${AI_COMPARISON_LOGS_MEAL_ID_INDEX_SQL}
`;

interface PersistedAiComparisonLogRow {
  id: string;
  schema_version: number;
  recorded_at: number;
  meal_id: string;
  capture_source: string;
  selection_outcome: string;
  adopted_model_id: string | null;
  payload_json: string;
}

export interface AiComparisonLogSummary {
  count: number;
  estimatedBytes: number;
}

export interface ExportAiComparisonLogsResult {
  fileName: string;
  fileUri: string;
  count: number;
  byteSize: number;
}

export interface RecordBestEffortComparisonLogParams {
  mealId: string;
  finalReview: Pick<
    CaptureReviewState,
    'source' | 'mealName' | 'cuisineType' | 'notes' | 'isHomemade'
  >;
  snapshot: MultiModelComparisonSnapshot;
  recordedAt?: number;
}

export interface UpsertEditComparisonLogParams {
  mealId: string;
  finalReview: Pick<CaptureReviewState, 'mealName' | 'cuisineType' | 'notes' | 'isHomemade'>;
  snapshot: MultiModelComparisonSnapshot;
  editedAt?: number;
}

let comparisonDb: SQLiteDatabase | null = null;
let comparisonInitialized = false;
let memoryComparisonLogs: PersistedAiComparisonLogRow[] = [];

function isNativeRuntime() {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function ensureComparisonDatabase(): SQLiteDatabase {
  if (!comparisonDb) {
    comparisonDb = openDatabaseSync(AI_COMPARISON_DB_NAME);
  }

  if (!comparisonInitialized) {
    const versionRow = comparisonDb.getFirstSync<{ user_version: number }>('PRAGMA user_version');
    const currentVersion = versionRow?.user_version ?? 0;
    if (currentVersion < AI_COMPARISON_DB_SCHEMA_VERSION) {
      comparisonDb.execSync(AI_COMPARISON_LOGS_TABLE_SQL);
      comparisonDb.execSync(`PRAGMA user_version = ${AI_COMPARISON_DB_SCHEMA_VERSION}`);
    } else {
      comparisonDb.execSync(AI_COMPARISON_LOGS_MEAL_ID_INDEX_SQL);
    }
    comparisonInitialized = true;
  }

  return comparisonDb;
}

async function initializeComparisonDb(): Promise<void> {
  if (isNativeRuntime()) {
    ensureComparisonDatabase();
  } else {
    comparisonInitialized = true;
  }
}

export function resetInMemoryAiComparisonLogs(): void {
  memoryComparisonLogs = [];
}

function computeUtf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return unescape(encodeURIComponent(value)).length;
}

export function generateAiComparisonJsonlFileName(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `dining-memory-ai-comparison-${datePart}-${timePart}.jsonl`;
}

function parseExistingPayload(payloadJson: string): Partial<AiComparisonLogRecord> | null {
  try {
    const parsed = JSON.parse(payloadJson) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<AiComparisonLogRecord>) : null;
  } catch {
    return null;
  }
}

function toPersistedRow(record: AiComparisonLogRecord): PersistedAiComparisonLogRow {
  return {
    id: record.id,
    schema_version: AI_COMPARISON_LOG_SCHEMA_VERSION,
    recorded_at: record.recordedAt,
    meal_id: record.mealId,
    capture_source: record.captureSource,
    selection_outcome: record.selection.outcome,
    adopted_model_id: record.selection.adoptedModelId,
    payload_json: JSON.stringify(record),
  };
}

export const aiComparisonLogRepository = {
  async recordBestEffort(
    params: RecordBestEffortComparisonLogParams
  ): Promise<AiComparisonLogRecord | null> {
    try {
      await initializeComparisonDb();

      const id = Crypto.randomUUID();
      const recordedAt = params.recordedAt ?? Date.now();
      const record = buildAiComparisonLogRecord({
        id,
        recordedAt,
        mealId: params.mealId,
        finalReview: params.finalReview,
        snapshot: params.snapshot,
        recordOrigin: 'capture_only',
        editedAfterCapture: false,
        editedAt: null,
        editCount: 0,
        initialSelectionOutcome: null,
      });

      const row = toPersistedRow(record);

      if (isNativeRuntime()) {
        const db = ensureComparisonDatabase();
        await db.runAsync(
          `INSERT INTO ai_model_comparison_logs (
            id, schema_version, recorded_at, meal_id, capture_source,
            selection_outcome, adopted_model_id, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          row.id,
          row.schema_version,
          row.recorded_at,
          row.meal_id,
          row.capture_source,
          row.selection_outcome,
          row.adopted_model_id,
          row.payload_json
        );
      } else {
        memoryComparisonLogs.push(row);
      }

      return record;
    } catch (error) {
      console.warn('Failed to record AI comparison log:', sanitizeLogObject(error));
      return null;
    }
  },

  async upsertEditComparisonLogBestEffort(
    params: UpsertEditComparisonLogParams
  ): Promise<AiComparisonLogRecord | null> {
    try {
      await initializeComparisonDb();

      const editedAt = params.editedAt ?? Date.now();
      let existingRow: PersistedAiComparisonLogRow | null = null;
      let existingMemoryIndex = -1;

      if (isNativeRuntime()) {
        const db = ensureComparisonDatabase();
        existingRow = await db.getFirstAsync<PersistedAiComparisonLogRow>(
          `SELECT id, schema_version, recorded_at, meal_id, capture_source,
                  selection_outcome, adopted_model_id, payload_json
           FROM ai_model_comparison_logs
           WHERE meal_id = ?
           ORDER BY recorded_at DESC, id DESC
           LIMIT 1`,
          params.mealId
        );
      } else {
        existingMemoryIndex = memoryComparisonLogs.findIndex(
          item => item.meal_id === params.mealId
        );
        existingRow = existingMemoryIndex >= 0 ? memoryComparisonLogs[existingMemoryIndex] : null;
      }

      let record: AiComparisonLogRecord;

      if (existingRow) {
        const existingPayload = parseExistingPayload(existingRow.payload_json);
        const existingCaptureSource = (existingPayload?.captureSource ??
          existingRow.capture_source) as AiComparisonCaptureSource;
        const wasEditOnly =
          existingPayload?.recordOrigin === 'edit_only_no_capture_log' ||
          existingCaptureSource === 'edit';
        const prevEditCount =
          typeof existingPayload?.editCount === 'number' &&
          Number.isFinite(existingPayload.editCount)
            ? existingPayload.editCount
            : 0;

        const recordOrigin: AiComparisonRecordOrigin = wasEditOnly
          ? 'edit_only_no_capture_log'
          : 'capture_overwritten_by_edit';

        const initialSelectionOutcome: AiComparisonSelectionOutcome | null = wasEditOnly
          ? null
          : (existingPayload?.initialSelectionOutcome ??
            existingPayload?.selection?.outcome ??
            (existingRow.selection_outcome as AiComparisonSelectionOutcome));

        record = buildAiComparisonLogRecord({
          id: existingRow.id,
          recordedAt: existingRow.recorded_at,
          mealId: params.mealId,
          finalReview: {
            source: existingCaptureSource,
            mealName: params.finalReview.mealName,
            cuisineType: params.finalReview.cuisineType,
            notes: params.finalReview.notes,
            isHomemade: params.finalReview.isHomemade,
          },
          snapshot: params.snapshot,
          recordOrigin,
          editedAfterCapture: true,
          editedAt,
          editCount: prevEditCount + 1,
          initialSelectionOutcome,
        });

        const updatedRow = toPersistedRow(record);
        if (isNativeRuntime()) {
          const db = ensureComparisonDatabase();
          await db.runAsync(
            `UPDATE ai_model_comparison_logs
             SET schema_version = ?, recorded_at = ?, capture_source = ?,
                 selection_outcome = ?, adopted_model_id = ?, payload_json = ?
             WHERE id = ?`,
            updatedRow.schema_version,
            updatedRow.recorded_at,
            updatedRow.capture_source,
            updatedRow.selection_outcome,
            updatedRow.adopted_model_id,
            updatedRow.payload_json,
            updatedRow.id
          );
        } else {
          memoryComparisonLogs[existingMemoryIndex] = updatedRow;
        }
      } else {
        const id = Crypto.randomUUID();
        record = buildAiComparisonLogRecord({
          id,
          recordedAt: editedAt,
          mealId: params.mealId,
          finalReview: {
            source: 'edit',
            mealName: params.finalReview.mealName,
            cuisineType: params.finalReview.cuisineType,
            notes: params.finalReview.notes,
            isHomemade: params.finalReview.isHomemade,
          },
          snapshot: params.snapshot,
          recordOrigin: 'edit_only_no_capture_log',
          editedAfterCapture: true,
          editedAt,
          editCount: 1,
          initialSelectionOutcome: null,
        });

        const insertedRow = toPersistedRow(record);
        if (isNativeRuntime()) {
          const db = ensureComparisonDatabase();
          await db.runAsync(
            `INSERT INTO ai_model_comparison_logs (
              id, schema_version, recorded_at, meal_id, capture_source,
              selection_outcome, adopted_model_id, payload_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            insertedRow.id,
            insertedRow.schema_version,
            insertedRow.recorded_at,
            insertedRow.meal_id,
            insertedRow.capture_source,
            insertedRow.selection_outcome,
            insertedRow.adopted_model_id,
            insertedRow.payload_json
          );
        } else {
          memoryComparisonLogs.push(insertedRow);
        }
      }

      return record;
    } catch (error) {
      console.warn('Failed to upsert edit AI comparison log:', sanitizeLogObject(error));
      return null;
    }
  },

  async getSummary(): Promise<AiComparisonLogSummary> {
    await initializeComparisonDb();

    if (isNativeRuntime()) {
      const db = ensureComparisonDatabase();
      const row = await db.getFirstAsync<{ count: number | null; bytes: number | null }>(
        'SELECT COUNT(*) as count, COALESCE(SUM(LENGTH(CAST(payload_json AS BLOB))), 0) as bytes FROM ai_model_comparison_logs'
      );
      const count = row?.count ?? 0;
      const bytes = row?.bytes ?? 0;
      return {
        count,
        estimatedBytes: count > 0 ? bytes + count : 0,
      };
    }

    const count = memoryComparisonLogs.length;
    const bytes = memoryComparisonLogs.reduce(
      (sum, row) => sum + computeUtf8ByteLength(row.payload_json) + 1,
      0
    );
    return {
      count,
      estimatedBytes: bytes,
    };
  },

  async getAllJsonlLines(): Promise<string[]> {
    await initializeComparisonDb();

    if (isNativeRuntime()) {
      const db = ensureComparisonDatabase();
      const rows = await db.getAllAsync<{ payload_json: string }>(
        'SELECT payload_json FROM ai_model_comparison_logs ORDER BY recorded_at ASC, id ASC'
      );
      return rows.map(row => row.payload_json);
    }

    return [...memoryComparisonLogs]
      .sort((a, b) => a.recorded_at - b.recorded_at || a.id.localeCompare(b.id))
      .map(row => row.payload_json);
  },

  async exportLogsAsJsonl(): Promise<ExportAiComparisonLogsResult> {
    const lines = await this.getAllJsonlLines();
    if (lines.length === 0) {
      throw new Error('書き出すAI比較ログがありません。');
    }

    if (!cacheDirectory) {
      throw new Error('一時保存ディレクトリを利用できません。');
    }

    const isShareAvailable = await Sharing.isAvailableAsync();
    if (!isShareAvailable) {
      throw new Error('ファイルの共有機能が利用できません。');
    }

    const fileName = generateAiComparisonJsonlFileName();
    const fileUri = `${ensureTrailingSlash(cacheDirectory)}${fileName}`;
    const content = `${lines.join('\n')}\n`;
    const byteSize = computeUtf8ByteLength(content);

    await writeAsStringAsync(fileUri, content);
    await Sharing.shareAsync(fileUri, {
      mimeType: 'text/plain',
      dialogTitle: 'AI比較ログを書き出す',
      UTI: 'public.plain-text',
    });

    return {
      fileName,
      fileUri,
      count: lines.length,
      byteSize,
    };
  },

  async clearAllLogs(): Promise<void> {
    await initializeComparisonDb();

    if (isNativeRuntime()) {
      const db = ensureComparisonDatabase();
      await db.runAsync('DELETE FROM ai_model_comparison_logs');
      return;
    }

    memoryComparisonLogs = [];
  },
};
