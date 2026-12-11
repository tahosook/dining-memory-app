import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as Sharing from 'expo-sharing';
import { writeAsStringAsync } from 'expo-file-system/legacy';
import {
  aiComparisonLogRepository,
  resetInMemoryAiComparisonLogs,
} from '../src/database/services/aiComparisonLogRepository';
import type { MultiModelPredictionsMap } from '../src/ai/mealInputAssist/multiModelMealAssistRunner';
import type { ComparisonSnapshotInput } from '../src/domain/ai/aiComparisonOutcome';
import type { MultiModelComparisonSnapshot } from '../src/hooks/cameraCapture/useMultiModelCaptureAssist';

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///mock-cache/',
  writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
}));

function createSampleSnapshot(): MultiModelComparisonSnapshot {
  const predictions: MultiModelPredictionsMap = {
    cooking_method_9class: {
      modelId: 'cooking_method_9class',
      modelVersion: 'cm-v1',
      status: 'success',
      latencyMs: 30,
      errorCode: null,
      errorMessage: null,
      topRawLabels: [{ label: 'curry_rice', score: 0.9 }],
      derivedScene: null,
      suggestions: {
        source: 'mediapipe-static-image',
        mealNames: [
          {
            value: 'カレーライス',
            label: 'カレーライス',
            confidence: 0.9,
            source: 'mediapipe-static-image',
          },
        ],
        cuisineTypes: [
          {
            value: '洋食',
            label: '洋食',
            confidence: 0.9,
            source: 'mediapipe-static-image',
          },
        ],
        noteDraft: null,
      },
    },
    universal_dining_23class: {
      modelId: 'universal_dining_23class',
      modelVersion: 'ud-v2',
      status: 'success',
      latencyMs: 40,
      errorCode: null,
      errorMessage: null,
      topRawLabels: [],
      derivedScene: null,
      suggestions: {
        source: 'mediapipe-static-image',
        mealNames: [],
        cuisineTypes: [],
        noteDraft: null,
      },
    },
    personal_dual_dish: {
      modelId: 'personal_dual_dish',
      modelVersion: 'pd-v2',
      status: 'success',
      latencyMs: 55,
      errorCode: null,
      errorMessage: null,
      topRawLabels: { main: [{ label: 'curry', score: 0.85 }], side: [] },
      derivedScene: 'カレー',
      suggestions: {
        source: 'mediapipe-static-image',
        mealNames: [
          {
            value: 'カレー',
            label: 'カレー',
            confidence: 0.85,
            source: 'mediapipe-static-image',
          },
        ],
        cuisineTypes: [
          {
            value: '洋食',
            label: '洋食',
            confidence: 0.85,
            source: 'mediapipe-static-image',
          },
        ],
        noteDraft: {
          value: '主菜: カレー',
          label: '主菜: カレー',
          confidence: 0.85,
          source: 'mediapipe-static-image',
        },
      },
    },
  };

  return {
    captureSource: 'camera',
    photoTimestampMs: 1733800000000,
    availability: { kind: 'enabled' },
    predictions,
    selection: {
      kind: 'adopted',
      modelId: 'cooking_method_9class',
      selectedMealNameRank: 1,
    },
    selectionChangesCount: 1,
    visitedModels: ['cooking_method_9class'],
    draftTracking: {
      mealNameAutoFilledValue: 'カレーライス',
      mealNameSkippedManual: false,
      selectedMealNameRank: 1,
      cuisineAutoFilledValue: '洋食',
      cuisineSkippedManual: false,
      noteDraftAutoFilledValue: null,
      noteDraftSkippedManual: false,
      noteDraftManualAppended: false,
      noteDraftRolledBackOnSwitch: false,
    },
  };
}

describe('aiComparisonLogRepository', () => {
  const originalOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'web';
    resetInMemoryAiComparisonLogs();
    (Crypto.randomUUID as jest.Mock).mockReturnValue('uuid-comparison-1');
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    (Sharing.shareAsync as jest.Mock).mockResolvedValue(undefined);
  });

  afterAll(() => {
    Platform.OS = originalOs;
  });

  test('records, summarizes, exports JSONL via share sheet, and clears logs in memory mode', async () => {
    const emptySummary = await aiComparisonLogRepository.getSummary();
    expect(emptySummary).toEqual({ count: 0, estimatedBytes: 0 });

    const saved = await aiComparisonLogRepository.recordBestEffort({
      mealId: 'meal-100',
      recordedAt: 1733800005000,
      finalReview: {
        source: 'camera',
        mealName: 'カレーライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: true,
      },
      snapshot: createSampleSnapshot(),
    });

    expect(saved?.id).toBe('uuid-comparison-1');

    const summary = await aiComparisonLogRepository.getSummary();
    expect(summary.count).toBe(1);
    expect(summary.estimatedBytes).toBeGreaterThan(200);

    const lines = await aiComparisonLogRepository.getAllJsonlLines();
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual(
      expect.objectContaining({
        id: 'uuid-comparison-1',
        mealId: 'meal-100',
      })
    );

    const exported = await aiComparisonLogRepository.exportLogsAsJsonl();
    expect(exported.count).toBe(1);
    expect(exported.fileName).toMatch(/^dining-memory-ai-comparison-\d{8}-\d{6}\.jsonl$/);
    expect(writeAsStringAsync).toHaveBeenCalledWith(
      expect.stringContaining('file:///mock-cache/dining-memory-ai-comparison-'),
      `${lines[0]}\n`
    );
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      exported.fileUri,
      expect.objectContaining({
        mimeType: 'text/plain',
        dialogTitle: 'AI比較ログを書き出す',
      })
    );

    await aiComparisonLogRepository.clearAllLogs();
    expect(await aiComparisonLogRepository.getSummary()).toEqual({ count: 0, estimatedBytes: 0 });
  });

  test('throws descriptive error when exporting empty logs or when share sheet is unavailable', async () => {
    await expect(aiComparisonLogRepository.exportLogsAsJsonl()).rejects.toThrow(
      '書き出すAI比較ログがありません。'
    );

    await aiComparisonLogRepository.recordBestEffort({
      mealId: 'meal-101',
      finalReview: {
        source: 'library',
        mealName: 'カレー',
        cuisineType: '洋食',
        notes: '',
        isHomemade: false,
      },
      snapshot: createSampleSnapshot(),
    });

    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValueOnce(false);
    await expect(aiComparisonLogRepository.exportLogsAsJsonl()).rejects.toThrow(
      'ファイルの共有機能が利用できません。'
    );
  });

  test('swallows errors in recordBestEffort and uses isolated DiningMemoryAiComparison.db on native', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());

    const mockTxn = {
      execAsync: jest.fn().mockResolvedValue(undefined),
      runAsync: jest.fn().mockRejectedValueOnce(new Error('sqlite disk full')),
      getFirstAsync: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ count: 2, bytes: 1200 }),
      getAllAsync: jest.fn().mockResolvedValue([{ payload_json: '{"id":"a"}' }]),
    };
    const mockDb = {
      ...mockTxn,
      getFirstSync: jest.fn(() => ({ user_version: 0 })),
      execSync: jest.fn(),
      withExclusiveTransactionAsync: jest.fn(
        async (task: (txn: typeof mockTxn) => Promise<void>): Promise<void> => task(mockTxn)
      ),
    };
    const mockOpenDatabaseSync = jest.fn(() => mockDb);

    await jest.isolateModulesAsync(async () => {
      jest.doMock('react-native', () => ({
        Platform: { OS: 'android' },
      }));
      jest.doMock('expo-sqlite', () => ({
        openDatabaseSync: mockOpenDatabaseSync,
      }));
      jest.doMock('expo-crypto', () => ({
        randomUUID: jest.fn(() => 'native-uuid-1'),
      }));

      const nativeModule =
        require('../src/database/services/aiComparisonLogRepository') as typeof import('../src/database/services/aiComparisonLogRepository');

      // Best-effort recording must resolve to null instead of throwing on SQLite errors.
      const failedRecord = await nativeModule.aiComparisonLogRepository.recordBestEffort({
        mealId: 'meal-native-1',
        finalReview: {
          source: 'camera',
          mealName: 'カレーライス',
          cuisineType: '洋食',
          notes: '',
          isHomemade: true,
        },
        snapshot: createSampleSnapshot(),
      });

      expect(failedRecord).toBeNull();
      expect(mockOpenDatabaseSync).toHaveBeenCalledWith('DiningMemoryAiComparison.db');
      expect(mockDb.execSync).toHaveBeenCalledWith(
        expect.stringContaining('CREATE TABLE IF NOT EXISTS ai_model_comparison_logs')
      );
      expect(mockDb.execSync).toHaveBeenCalledWith(
        expect.stringContaining('idx_ai_comparison_logs_meal_id_unique')
      );
      expect(mockDb.execSync).toHaveBeenCalledWith('PRAGMA user_version = 2');

      const summary = await nativeModule.aiComparisonLogRepository.getSummary();
      expect(summary).toEqual({ count: 2, estimatedBytes: 1202 });

      mockDb.runAsync.mockResolvedValueOnce(undefined);
      await nativeModule.aiComparisonLogRepository.clearAllLogs();
      expect(mockDb.runAsync).toHaveBeenLastCalledWith('DELETE FROM ai_model_comparison_logs');
    });

    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  test('upsertEditComparisonLogBestEffort overwrites existing meal_id log while keeping count=1 and provenance', async () => {
    await aiComparisonLogRepository.recordBestEffort({
      mealId: 'meal-200',
      recordedAt: 1733800000000,
      finalReview: {
        source: 'library',
        mealName: 'カレーライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: false,
      },
      snapshot: createSampleSnapshot(),
    });

    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);

    const editSnapshot: MultiModelComparisonSnapshot = {
      ...createSampleSnapshot(),
      selection: {
        kind: 'adopted',
        modelId: 'personal_dual_dish',
        selectedMealNameRank: 1,
      },
      draftTracking: {
        ...createSampleSnapshot().draftTracking,
        mealNameAutoFilledValue: 'カレー',
        noteDraftAutoFilledValue: '主菜: カレー',
      },
    };

    const firstEdit = await aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'meal-200',
      editedAt: 1733800100000,
      finalReview: {
        mealName: 'カレー',
        cuisineType: '洋食',
        notes: '主菜: カレー',
        isHomemade: false,
      },
      snapshot: editSnapshot,
    });

    expect(firstEdit).not.toBeNull();
    expect(firstEdit?.id).toBe('uuid-comparison-1');
    expect(firstEdit?.recordedAt).toBe(1733800000000);
    expect(firstEdit?.captureSource).toBe('library');
    expect(firstEdit?.recordOrigin).toBe('capture_overwritten_by_edit');
    expect(firstEdit?.editedAfterCapture).toBe(true);
    expect(firstEdit?.editedAt).toBe(1733800100000);
    expect(firstEdit?.editCount).toBe(1);
    expect(firstEdit?.initialSelectionOutcome).toBe('adopted_cooking_method_9class');
    expect(firstEdit?.selection.outcome).toBe('adopted_personal_dual_dish');
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);

    // Second edit on the same meal preserves the original initialSelectionOutcome and increments editCount
    const secondEdit = await aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'meal-200',
      editedAt: 1733800200000,
      finalReview: {
        mealName: 'チキンカレー',
        cuisineType: '洋食',
        notes: '主菜: カレー',
        isHomemade: false,
      },
      snapshot: {
        ...editSnapshot,
        selection: { kind: 'explicit_none' },
      },
    });

    expect(secondEdit?.id).toBe('uuid-comparison-1');
    expect(secondEdit?.editCount).toBe(2);
    expect(secondEdit?.initialSelectionOutcome).toBe('adopted_cooking_method_9class');
    expect(secondEdit?.selection.outcome).toBe('explicit_none');
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);
  });

  test('upsertEditComparisonLogBestEffort creates edit_only_no_capture_log when no prior capture log exists', async () => {
    (Crypto.randomUUID as jest.Mock).mockReturnValueOnce('uuid-legacy-edit-1');

    const firstLegacyEdit = await aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'legacy-meal-1',
      editedAt: 1733800500000,
      finalReview: {
        mealName: 'カレーライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: true,
      },
      snapshot: createSampleSnapshot(),
    });

    expect(firstLegacyEdit?.id).toBe('uuid-legacy-edit-1');
    expect(firstLegacyEdit?.captureSource).toBe('edit');
    expect(firstLegacyEdit?.recordOrigin).toBe('edit_only_no_capture_log');
    expect(firstLegacyEdit?.editedAfterCapture).toBe(true);
    expect(firstLegacyEdit?.editedAt).toBe(1733800500000);
    expect(firstLegacyEdit?.editCount).toBe(1);
    expect(firstLegacyEdit?.initialSelectionOutcome).toBeNull();
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);

    // Second edit on that same legacy meal retains edit_only_no_capture_log and increments editCount
    const secondLegacyEdit = await aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'legacy-meal-1',
      editedAt: 1733800600000,
      finalReview: {
        mealName: 'カレーライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: true,
      },
      snapshot: createSampleSnapshot(),
    });

    expect(secondLegacyEdit?.id).toBe('uuid-legacy-edit-1');
    expect(secondLegacyEdit?.captureSource).toBe('edit');
    expect(secondLegacyEdit?.recordOrigin).toBe('edit_only_no_capture_log');
    expect(secondLegacyEdit?.editCount).toBe(2);
    expect(secondLegacyEdit?.initialSelectionOutcome).toBeNull();
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);
  });

  test('native SQLite migration deduplicates existing v1 meal_id duplicates before creating unique index and executes upsert transactionally', async () => {
    const existingV1Capture = {
      schemaVersion: 1,
      id: 'existing-native-id',
      recordedAt: 1733800000000,
      mealId: 'meal-native-existing',
      captureSource: 'camera',
      recordOrigin: 'capture_only',
      editedAfterCapture: false,
      editedAt: null,
      editCount: 0,
      initialSelectionOutcome: null,
      selection: { outcome: 'explicit_none' },
    };
    const existingV1DuplicateEdit = {
      schemaVersion: 1,
      id: 'dup-native-id',
      recordedAt: 1733800100000,
      mealId: 'meal-native-existing',
      captureSource: 'camera',
      recordOrigin: 'capture_overwritten_by_edit',
      editedAfterCapture: true,
      editedAt: 1733800200000,
      editCount: 1,
      initialSelectionOutcome: 'explicit_none',
      selection: { outcome: 'adopted_personal_dual_dish' },
    };

    const consolidatedRow = {
      id: 'existing-native-id',
      schema_version: 1,
      recorded_at: 1733800000000,
      meal_id: 'meal-native-existing',
      capture_source: 'camera',
      selection_outcome: 'adopted_personal_dual_dish',
      adopted_model_id: 'personal_dual_dish',
      payload_json: JSON.stringify({
        ...existingV1DuplicateEdit,
        id: 'existing-native-id',
        recordedAt: 1733800000000,
      }),
    };

    const mockTxn = {
      execAsync: jest.fn().mockResolvedValue(undefined),
      runAsync: jest.fn().mockResolvedValue(undefined),
      getFirstAsync: jest.fn().mockResolvedValue(consolidatedRow),
      getAllAsync: jest
        .fn()
        // Duplicate groups during v1 -> v2 migration
        .mockResolvedValueOnce([{ meal_id: 'meal-native-existing' }])
        // Duplicate rows for meal-native-existing
        .mockResolvedValueOnce([
          {
            id: 'existing-native-id',
            schema_version: 1,
            recorded_at: 1733800000000,
            meal_id: 'meal-native-existing',
            capture_source: 'camera',
            selection_outcome: 'explicit_none',
            adopted_model_id: null,
            payload_json: JSON.stringify(existingV1Capture),
          },
          {
            id: 'dup-native-id',
            schema_version: 1,
            recorded_at: 1733800100000,
            meal_id: 'meal-native-existing',
            capture_source: 'camera',
            selection_outcome: 'adopted_personal_dual_dish',
            adopted_model_id: 'personal_dual_dish',
            payload_json: JSON.stringify(existingV1DuplicateEdit),
          },
        ]),
    };
    const mockDb = {
      ...mockTxn,
      getFirstSync: jest.fn(() => ({ user_version: 1 })),
      execSync: jest.fn(),
      withExclusiveTransactionAsync: jest.fn(
        async (task: (txn: typeof mockTxn) => Promise<void>): Promise<void> => task(mockTxn)
      ),
    };
    const mockOpenDatabaseSync = jest.fn(() => mockDb);

    await jest.isolateModulesAsync(async () => {
      jest.doMock('react-native', () => ({
        Platform: { OS: 'android' },
      }));
      jest.doMock('expo-sqlite', () => ({
        openDatabaseSync: mockOpenDatabaseSync,
      }));
      jest.doMock('expo-crypto', () => ({
        randomUUID: jest.fn(() => 'unused-uuid'),
      }));

      const nativeModule =
        require('../src/database/services/aiComparisonLogRepository') as typeof import('../src/database/services/aiComparisonLogRepository');

      const updated =
        await nativeModule.aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
          mealId: 'meal-native-existing',
          editedAt: 1733800900000,
          finalReview: {
            mealName: 'カレーライス',
            cuisineType: '洋食',
            notes: '',
            isHomemade: true,
          },
          snapshot: createSampleSnapshot(),
        });

      expect(mockDb.withExclusiveTransactionAsync).toHaveBeenCalledTimes(2);
      // Migration consolidated duplicate meal_id rows BEFORE creating unique index and bumping user_version
      expect(mockDb.runAsync).toHaveBeenCalledWith(
        expect.stringContaining(
          'DELETE FROM ai_model_comparison_logs WHERE meal_id = ? AND id != ?'
        ),
        'meal-native-existing',
        'existing-native-id'
      );
      expect(mockDb.execAsync).toHaveBeenCalledWith(
        expect.stringContaining('DROP INDEX IF EXISTS idx_ai_comparison_logs_meal_id')
      );
      expect(mockDb.execAsync).toHaveBeenCalledWith(
        expect.stringContaining('idx_ai_comparison_logs_meal_id_unique')
      );
      expect(mockDb.execAsync).toHaveBeenCalledWith(
        expect.stringContaining('PRAGMA user_version = 2')
      );
      // Upsert ran UPDATE inside exclusive transaction carrying over editCount=1->2 and initialSelectionOutcome
      expect(mockDb.runAsync).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE ai_model_comparison_logs'),
        1,
        1733800000000,
        'camera',
        'adopted_cooking_method_9class',
        'cooking_method_9class',
        expect.any(String),
        'existing-native-id'
      );
      expect(updated?.initialSelectionOutcome).toBe('explicit_none');
      expect(updated?.editCount).toBe(2);
      expect(updated?.recordOrigin).toBe('capture_overwritten_by_edit');
    });
  });

  test('serializes concurrent capture + multiple edit upserts for the same mealId without losing editCount or initialSelectionOutcome', async () => {
    const capturePromise = aiComparisonLogRepository.recordBestEffort({
      mealId: 'meal-concurrent-1',
      recordedAt: 1733800000000,
      finalReview: {
        source: 'camera',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '',
        isHomemade: true,
      },
      snapshot: {
        ...createSampleSnapshot(),
        selection: { kind: 'explicit_none' },
      },
    });

    const editPromise1 = aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'meal-concurrent-1',
      editedAt: 1733800100000,
      finalReview: {
        mealName: 'カレーライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: true,
      },
      snapshot: createSampleSnapshot(),
    });

    const editPromise2 = aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'meal-concurrent-1',
      editedAt: 1733800200000,
      finalReview: {
        mealName: 'カツカレー',
        cuisineType: '洋食',
        notes: '',
        isHomemade: true,
      },
      snapshot: {
        ...createSampleSnapshot(),
        selection: {
          kind: 'adopted',
          modelId: 'personal_dual_dish',
          selectedMealNameRank: 1,
        },
      },
    });

    const [capRes, edit1Res, edit2Res] = await Promise.all([
      capturePromise,
      editPromise1,
      editPromise2,
    ]);

    expect(capRes).not.toBeNull();
    expect(edit1Res?.editCount).toBe(1);
    expect(edit1Res?.initialSelectionOutcome).toBe('explicit_none');
    expect(edit2Res?.editCount).toBe(2);
    expect(edit2Res?.initialSelectionOutcome).toBe('explicit_none');
    expect(edit2Res?.recordOrigin).toBe('capture_overwritten_by_edit');
    expect(edit2Res?.selection.outcome).toBe('adopted_personal_dual_dish');
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);
  });

  test('upserts local <-> gemini_flash_lite transitions while keeping 1 row per mealId and tracking provenance', async () => {
    const geminiSnapshot: ComparisonSnapshotInput = {
      ...createSampleSnapshot(),
      predictions: {
        ...createSampleSnapshot().predictions,
        gemini_flash_lite: {
          modelId: 'gemini_flash_lite',
          modelVersion: 'gemini-3.5-flash-lite',
          status: 'success',
          latencyMs: 540,
          errorCode: null,
          errorMessage: null,
          topRawLabels: null,
          derivedScene: null,
          suggestions: {
            source: 'gemini-flash-lite',
            mealNames: [
              {
                value: 'ポークカレー',
                label: 'ポークカレー',
                confidence: 0.93,
                source: 'gemini-flash-lite',
              },
            ],
            cuisineTypes: [
              {
                value: '洋食',
                label: '洋食',
                confidence: 0.93,
                source: 'gemini-flash-lite',
              },
            ],
            noteDraft: {
              value: 'スパイシーなポークカレー',
              label: 'スパイシーなポークカレー',
              confidence: 0.93,
              source: 'gemini-flash-lite',
            },
          },
        },
      },
      selection: {
        kind: 'adopted',
        modelId: 'gemini_flash_lite',
        selectedMealNameRank: 1,
      },
      visitedModels: ['cooking_method_9class', 'gemini_flash_lite'],
      draftTracking: {
        mealNameAutoFilledValue: 'ポークカレー',
        mealNameSkippedManual: false,
        selectedMealNameRank: 1,
        cuisineAutoFilledValue: '洋食',
        cuisineSkippedManual: false,
        noteDraftAutoFilledValue: 'スパイシーなポークカレー',
        noteDraftSkippedManual: false,
        noteDraftManualAppended: false,
        noteDraftRolledBackOnSwitch: false,
      },
    };

    // 1. Capture initially adopted local model
    const captured = await aiComparisonLogRepository.recordBestEffort({
      mealId: 'meal-gemini-transition-1',
      recordedAt: 1733800000000,
      finalReview: {
        source: 'camera',
        mealName: 'カレーライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: false,
      },
      snapshot: createSampleSnapshot(),
    });
    expect(captured?.selection.outcome).toBe('adopted_cooking_method_9class');

    // 2. Edit switches from local -> gemini_flash_lite
    const overwrittenToGemini = await aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
      mealId: 'meal-gemini-transition-1',
      editedAt: 1733800500000,
      finalReview: {
        mealName: 'ポークカレー',
        cuisineType: '洋食',
        notes: 'スパイシーなポークカレー',
        isHomemade: false,
      },
      snapshot: geminiSnapshot,
    });
    expect(overwrittenToGemini?.id).toBe(captured?.id);
    expect(overwrittenToGemini?.recordOrigin).toBe('capture_overwritten_by_edit');
    expect(overwrittenToGemini?.initialSelectionOutcome).toBe('adopted_cooking_method_9class');
    expect(overwrittenToGemini?.selection.outcome).toBe('adopted_gemini_flash_lite');
    expect(overwrittenToGemini?.selection.adoptedModelId).toBe('gemini_flash_lite');
    expect(overwrittenToGemini?.editCount).toBe(1);
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);

    // 3. Second edit switches from gemini_flash_lite -> personal_dual_dish (keeps original capture initialSelectionOutcome)
    const overwrittenBackToLocal =
      await aiComparisonLogRepository.upsertEditComparisonLogBestEffort({
        mealId: 'meal-gemini-transition-1',
        editedAt: 1733800900000,
        finalReview: {
          mealName: 'カレー',
          cuisineType: '洋食',
          notes: '',
          isHomemade: true,
        },
        snapshot: {
          ...geminiSnapshot,
          selection: {
            kind: 'adopted',
            modelId: 'personal_dual_dish',
            selectedMealNameRank: 1,
          },
        },
      });
    expect(overwrittenBackToLocal?.id).toBe(captured?.id);
    expect(overwrittenBackToLocal?.editCount).toBe(2);
    expect(overwrittenBackToLocal?.initialSelectionOutcome).toBe('adopted_cooking_method_9class');
    expect(overwrittenBackToLocal?.selection.outcome).toBe('adopted_personal_dual_dish');
    expect((await aiComparisonLogRepository.getSummary()).count).toBe(1);
  });
});
