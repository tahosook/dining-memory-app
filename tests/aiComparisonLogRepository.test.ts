import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as Sharing from 'expo-sharing';
import { writeAsStringAsync } from 'expo-file-system/legacy';
import {
  aiComparisonLogRepository,
  resetInMemoryAiComparisonLogs,
} from '../src/database/services/aiComparisonLogRepository';
import type { MultiModelPredictionsMap } from '../src/ai/mealInputAssist/multiModelMealAssistRunner';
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

    const mockDb = {
      getFirstSync: jest.fn(() => ({ user_version: 0 })),
      execSync: jest.fn(),
      runAsync: jest.fn().mockRejectedValueOnce(new Error('sqlite disk full')),
      getFirstAsync: jest.fn().mockResolvedValue({ count: 2, bytes: 1200 }),
      getAllAsync: jest.fn().mockResolvedValue([{ payload_json: '{"id":"a"}' }]),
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
      expect(mockDb.execSync).toHaveBeenCalledWith('PRAGMA user_version = 1');

      const summary = await nativeModule.aiComparisonLogRepository.getSummary();
      expect(summary).toEqual({ count: 2, estimatedBytes: 1202 });

      mockDb.runAsync.mockResolvedValueOnce(undefined);
      await nativeModule.aiComparisonLogRepository.clearAllLogs();
      expect(mockDb.runAsync).toHaveBeenLastCalledWith('DELETE FROM ai_model_comparison_logs');
    });

    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
