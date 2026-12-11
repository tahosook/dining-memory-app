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
export const AI_COMPARISON_DB_SCHEMA_VERSION = 2;

const AI_COMPARISON_LOGS_MEAL_ID_UNIQUE_INDEX_SQL =
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_comparison_logs_meal_id_unique ON ai_model_comparison_logs(meal_id);';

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
  ${AI_COMPARISON_LOGS_MEAL_ID_UNIQUE_INDEX_SQL}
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
let comparisonInitPromise: Promise<void> | null = null;
let comparisonWriteQueue: Promise<void> = Promise.resolve();
let memoryComparisonLogs: PersistedAiComparisonLogRow[] = [];

type ComparisonDbTxn = Pick<
  SQLiteDatabase,
  'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'
>;

function isNativeRuntime() {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function enqueueComparisonWrite<T>(operation: () => Promise<T>): Promise<T> {
  const queued = comparisonWriteQueue.then(operation, operation);
  comparisonWriteQueue = queued.then(
    () => undefined,
    () => undefined
  );
  return queued;
}

async function runExclusiveTransaction(
  db: SQLiteDatabase,
  task: (txn: ComparisonDbTxn) => Promise<void>
): Promise<void> {
  if (typeof db.withExclusiveTransactionAsync === 'function') {
    await db.withExclusiveTransactionAsync(async txn => {
      await task(txn);
    });
    return;
  }
  await db.withTransactionAsync(async () => {
    await task(db);
  });
}

function ensureComparisonDatabaseHandle(): SQLiteDatabase {
  if (!comparisonDb) {
    comparisonDb = openDatabaseSync(AI_COMPARISON_DB_NAME);
  }
  return comparisonDb;
}

function getRowFreshnessTuple(row: PersistedAiComparisonLogRow): [number, number, number] {
  const payload = parseExistingPayload(row.payload_json);
  const editedAt =
    typeof payload?.editedAt === 'number' && Number.isFinite(payload.editedAt)
      ? payload.editedAt
      : row.recorded_at;
  const editCount =
    typeof payload?.editCount === 'number' && Number.isFinite(payload.editCount)
      ? payload.editCount
      : 0;
  const editedFlag = payload?.editedAfterCapture === true ? 1 : 0;
  return [editedAt, editCount, editedFlag];
}

function compareRowFreshness(
  left: PersistedAiComparisonLogRow,
  right: PersistedAiComparisonLogRow
): number {
  const a = getRowFreshnessTuple(left);
  const b = getRowFreshnessTuple(right);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return 0;
}

function consolidateDuplicateMealRows(
  rows: PersistedAiComparisonLogRow[]
): PersistedAiComparisonLogRow {
  const anchorRow = rows[0];
  let freshestRow = rows[rows.length - 1];
  for (const candidate of rows) {
    if (compareRowFreshness(candidate, freshestRow) >= 0) {
      freshestRow = candidate;
    }
  }

  const anchorPayload = parseExistingPayload(anchorRow.payload_json);
  const freshestPayload = parseExistingPayload(freshestRow.payload_json);
  const anchorCaptureSource = (anchorPayload?.captureSource ??
    anchorRow.capture_source) as AiComparisonCaptureSource;
  const hasAnyCaptureAnchor = anchorCaptureSource !== 'edit';
  const anyEdited = rows.some(item => {
    const parsed = parseExistingPayload(item.payload_json);
    return (
      parsed?.editedAfterCapture === true ||
      parsed?.recordOrigin === 'capture_overwritten_by_edit' ||
      parsed?.recordOrigin === 'edit_only_no_capture_log' ||
      item.capture_source === 'edit'
    );
  });

  const totalPriorEditCount = rows.reduce((sum, item) => {
    const parsed = parseExistingPayload(item.payload_json);
    const count =
      typeof parsed?.editCount === 'number' && Number.isFinite(parsed.editCount)
        ? parsed.editCount
        : 0;
    return sum + count;
  }, 0);
  const resolvedEditCount = anyEdited ? Math.max(totalPriorEditCount, 1) : 0;

  const initialSelectionOutcome: AiComparisonSelectionOutcome | null =
    anyEdited && hasAnyCaptureAnchor
      ? (anchorPayload?.initialSelectionOutcome ??
        anchorPayload?.selection?.outcome ??
        (anchorRow.selection_outcome as AiComparisonSelectionOutcome))
      : null;

  const mergedOrigin: AiComparisonRecordOrigin = anyEdited
    ? hasAnyCaptureAnchor
      ? 'capture_overwritten_by_edit'
      : 'edit_only_no_capture_log'
    : 'capture_only';

  const latestEditedAt = anyEdited
    ? typeof freshestPayload?.editedAt === 'number' && Number.isFinite(freshestPayload.editedAt)
      ? freshestPayload.editedAt
      : freshestRow.recorded_at
    : null;

  const mergedPayload: Partial<AiComparisonLogRecord> = {
    ...(freshestPayload ?? {}),
    schemaVersion: AI_COMPARISON_LOG_SCHEMA_VERSION,
    id: anchorRow.id,
    recordedAt: anchorRow.recorded_at,
    mealId: anchorRow.meal_id,
    captureSource: anchorCaptureSource,
    recordOrigin: mergedOrigin,
    editedAfterCapture: anyEdited,
    editedAt: latestEditedAt,
    editCount: resolvedEditCount,
    initialSelectionOutcome,
  };

  return {
    id: anchorRow.id,
    schema_version: AI_COMPARISON_LOG_SCHEMA_VERSION,
    recorded_at: anchorRow.recorded_at,
    meal_id: anchorRow.meal_id,
    capture_source: anchorCaptureSource,
    selection_outcome: freshestRow.selection_outcome,
    adopted_model_id: freshestRow.adopted_model_id,
    payload_json: JSON.stringify(mergedPayload),
  };
}

async function migrateComparisonDatabaseToV2(db: SQLiteDatabase): Promise<void> {
  await runExclusiveTransaction(db, async txn => {
    const duplicateGroups = await txn.getAllAsync<{ meal_id: string }>(
      'SELECT meal_id FROM ai_model_comparison_logs GROUP BY meal_id HAVING COUNT(*) > 1'
    );

    for (const group of duplicateGroups) {
      const rows = await txn.getAllAsync<PersistedAiComparisonLogRow>(
        `SELECT id, schema_version, recorded_at, meal_id, capture_source,
                selection_outcome, adopted_model_id, payload_json
         FROM ai_model_comparison_logs
         WHERE meal_id = ?
         ORDER BY recorded_at ASC, rowid ASC`,
        group.meal_id
      );

      if (rows.length <= 1) {
        continue;
      }

      const consolidated = consolidateDuplicateMealRows(rows);
      await txn.runAsync(
        `UPDATE ai_model_comparison_logs
         SET schema_version = ?, recorded_at = ?, capture_source = ?,
             selection_outcome = ?, adopted_model_id = ?, payload_json = ?
         WHERE id = ?`,
        consolidated.schema_version,
        consolidated.recorded_at,
        consolidated.capture_source,
        consolidated.selection_outcome,
        consolidated.adopted_model_id,
        consolidated.payload_json,
        consolidated.id
      );
      await txn.runAsync(
        'DELETE FROM ai_model_comparison_logs WHERE meal_id = ? AND id != ?',
        consolidated.meal_id,
        consolidated.id
      );
    }

    await txn.execAsync(`
      DROP INDEX IF EXISTS idx_ai_comparison_logs_meal_id;
      ${AI_COMPARISON_LOGS_MEAL_ID_UNIQUE_INDEX_SQL}
      PRAGMA user_version = ${AI_COMPARISON_DB_SCHEMA_VERSION};
    `);
  });
}

async function initializeComparisonDb(): Promise<void> {
  if (comparisonInitialized) {
    return;
  }

  if (!isNativeRuntime()) {
    comparisonInitialized = true;
    return;
  }

  if (comparisonInitPromise) {
    return comparisonInitPromise;
  }

  comparisonInitPromise = (async () => {
    const db = ensureComparisonDatabaseHandle();
    const versionRow = db.getFirstSync<{ user_version: number }>('PRAGMA user_version');
    const currentVersion = versionRow?.user_version ?? 0;

    if (currentVersion === 0) {
      db.execSync(AI_COMPARISON_LOGS_TABLE_SQL);
      db.execSync(`PRAGMA user_version = ${AI_COMPARISON_DB_SCHEMA_VERSION}`);
    } else if (currentVersion < AI_COMPARISON_DB_SCHEMA_VERSION) {
      await migrateComparisonDatabaseToV2(db);
    } else {
      db.execSync(AI_COMPARISON_LOGS_MEAL_ID_UNIQUE_INDEX_SQL);
    }
    comparisonInitialized = true;
  })().finally(() => {
    comparisonInitPromise = null;
  });

  return comparisonInitPromise;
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

function buildEditOverwriteRecord(
  existingRow: PersistedAiComparisonLogRow,
  params: UpsertEditComparisonLogParams,
  editedAt: number
): AiComparisonLogRecord {
  const existingPayload = parseExistingPayload(existingRow.payload_json);
  const existingCaptureSource = (existingPayload?.captureSource ??
    existingRow.capture_source) as AiComparisonCaptureSource;
  const wasEditOnly =
    existingPayload?.recordOrigin === 'edit_only_no_capture_log' ||
    existingCaptureSource === 'edit';
  const prevEditCount =
    typeof existingPayload?.editCount === 'number' && Number.isFinite(existingPayload.editCount)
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

  return buildAiComparisonLogRecord({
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
}

async function selectRowByMealId(
  txn: ComparisonDbTxn,
  mealId: string
): Promise<PersistedAiComparisonLogRow | null> {
  return txn.getFirstAsync<PersistedAiComparisonLogRow>(
    `SELECT id, schema_version, recorded_at, meal_id, capture_source,
            selection_outcome, adopted_model_id, payload_json
     FROM ai_model_comparison_logs
     WHERE meal_id = ?
     ORDER BY recorded_at DESC, id DESC
     LIMIT 1`,
    mealId
  );
}

async function updateRowInTxn(
  txn: ComparisonDbTxn,
  row: PersistedAiComparisonLogRow
): Promise<void> {
  await txn.runAsync(
    `UPDATE ai_model_comparison_logs
     SET schema_version = ?, recorded_at = ?, capture_source = ?,
         selection_outcome = ?, adopted_model_id = ?, payload_json = ?
     WHERE id = ?`,
    row.schema_version,
    row.recorded_at,
    row.capture_source,
    row.selection_outcome,
    row.adopted_model_id,
    row.payload_json,
    row.id
  );
}

async function insertRowInTxn(
  txn: ComparisonDbTxn,
  row: PersistedAiComparisonLogRow
): Promise<void> {
  await txn.runAsync(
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
}

export const aiComparisonLogRepository = {
  async recordBestEffort(
    params: RecordBestEffortComparisonLogParams
  ): Promise<AiComparisonLogRecord | null> {
    try {
      return await enqueueComparisonWrite(async () => {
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
          const db = ensureComparisonDatabaseHandle();
          let persistedRecord = record;
          await runExclusiveTransaction(db, async txn => {
            const existingRow = await selectRowByMealId(txn, params.mealId);
            if (existingRow) {
              persistedRecord = {
                ...record,
                id: existingRow.id,
              };
              await updateRowInTxn(txn, toPersistedRow(persistedRecord));
            } else {
              await insertRowInTxn(txn, row);
            }
          });
          return persistedRecord;
        }

        const existingIndex = memoryComparisonLogs.findIndex(
          item => item.meal_id === params.mealId
        );
        if (existingIndex >= 0) {
          const preservedIdRecord: AiComparisonLogRecord = {
            ...record,
            id: memoryComparisonLogs[existingIndex].id,
          };
          memoryComparisonLogs[existingIndex] = toPersistedRow(preservedIdRecord);
          return preservedIdRecord;
        }

        memoryComparisonLogs.push(row);
        return record;
      });
    } catch (error) {
      console.warn('Failed to record AI comparison log:', sanitizeLogObject(error));
      return null;
    }
  },

  async upsertEditComparisonLogBestEffort(
    params: UpsertEditComparisonLogParams
  ): Promise<AiComparisonLogRecord | null> {
    try {
      return await enqueueComparisonWrite(async () => {
        await initializeComparisonDb();

        const editedAt = params.editedAt ?? Date.now();

        if (isNativeRuntime()) {
          const db = ensureComparisonDatabaseHandle();
          let committedRecord: AiComparisonLogRecord | null = null;

          await runExclusiveTransaction(db, async txn => {
            const existingRow = await selectRowByMealId(txn, params.mealId);
            if (existingRow) {
              committedRecord = buildEditOverwriteRecord(existingRow, params, editedAt);
              await updateRowInTxn(txn, toPersistedRow(committedRecord));
            } else {
              const id = Crypto.randomUUID();
              committedRecord = buildAiComparisonLogRecord({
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
              await insertRowInTxn(txn, toPersistedRow(committedRecord));
            }
          });

          return committedRecord;
        }

        const existingMemoryIndex = memoryComparisonLogs.findIndex(
          item => item.meal_id === params.mealId
        );
        if (existingMemoryIndex >= 0) {
          const existingRow = memoryComparisonLogs[existingMemoryIndex];
          const record = buildEditOverwriteRecord(existingRow, params, editedAt);
          memoryComparisonLogs[existingMemoryIndex] = toPersistedRow(record);
          return record;
        }

        const id = Crypto.randomUUID();
        const record = buildAiComparisonLogRecord({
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
        memoryComparisonLogs.push(toPersistedRow(record));
        return record;
      });
    } catch (error) {
      console.warn('Failed to upsert edit AI comparison log:', sanitizeLogObject(error));
      return null;
    }
  },

  async getSummary(): Promise<AiComparisonLogSummary> {
    await initializeComparisonDb();

    if (isNativeRuntime()) {
      const db = ensureComparisonDatabaseHandle();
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
      const db = ensureComparisonDatabaseHandle();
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
    await enqueueComparisonWrite(async () => {
      await initializeComparisonDb();

      if (isNativeRuntime()) {
        const db = ensureComparisonDatabaseHandle();
        await db.runAsync('DELETE FROM ai_model_comparison_logs');
        return;
      }

      memoryComparisonLogs = [];
    });
  },
};
