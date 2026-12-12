import {
  AI_COMPARISON_LOG_SCHEMA_VERSION,
  buildAiComparisonLogRecord,
  computeNormalizedSimilarity,
  type ComparisonPredictionsMapInput,
  type ComparisonSnapshotInput,
} from '../src/domain/ai/aiComparisonOutcome';
import type { MultiModelPredictionsMap } from '../src/ai/mealInputAssist/multiModelMealAssistRunner';
import type { MultiModelComparisonSnapshot } from '../src/hooks/cameraCapture/useMultiModelCaptureAssist';

function createPredictions(
  overrides?: Partial<MultiModelPredictionsMap>
): MultiModelPredictionsMap {
  return {
    cooking_method_9class: {
      modelId: 'cooking_method_9class',
      modelVersion: 'cm-v1',
      status: 'success',
      latencyMs: 32,
      errorCode: null,
      errorMessage: null,
      topRawLabels: [{ label: 'grilled_fish', score: 0.91 }],
      derivedScene: null,
      suggestions: {
        source: 'mediapipe-static-image',
        mealNames: [
          {
            value: '焼き魚',
            label: '焼き魚',
            confidence: 0.91,
            source: 'mediapipe-static-image',
          },
        ],
        cuisineTypes: [
          {
            value: '和食',
            label: '和食',
            confidence: 0.91,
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
      latencyMs: 44,
      errorCode: null,
      errorMessage: null,
      topRawLabels: [{ label: 'set_meal', score: 0.85 }],
      derivedScene: null,
      suggestions: {
        source: 'mediapipe-static-image',
        mealNames: [
          {
            value: '定食',
            label: '定食',
            confidence: 0.85,
            source: 'mediapipe-static-image',
          },
          {
            value: '焼き魚定食',
            label: '焼き魚定食',
            confidence: 0.72,
            source: 'mediapipe-static-image',
          },
        ],
        cuisineTypes: [
          {
            value: '和食',
            label: '和食',
            confidence: 0.85,
            source: 'mediapipe-static-image',
          },
        ],
        noteDraft: null,
      },
    },
    personal_dual_dish: {
      modelId: 'personal_dual_dish',
      modelVersion: 'pd-v2',
      status: 'success',
      latencyMs: 65,
      errorCode: null,
      errorMessage: null,
      topRawLabels: {
        main: [{ label: 'grilled_salmon', score: 0.88 }],
        side: [{ label: 'miso_soup', score: 0.79 }],
      },
      derivedScene: '自宅の焼き鮭・味噌汁',
      suggestions: {
        source: 'mediapipe-static-image',
        mealNames: [
          {
            value: '焼き鮭',
            label: '焼き鮭',
            confidence: 0.88,
            source: 'mediapipe-static-image',
          },
        ],
        cuisineTypes: [
          {
            value: '和食',
            label: '和食',
            confidence: 0.88,
            source: 'mediapipe-static-image',
          },
        ],
        noteDraft: {
          value: '主菜: 焼き鮭 / 副菜: 味噌汁',
          label: '主菜: 焼き鮭 / 副菜: 味噌汁',
          confidence: 0.84,
          source: 'mediapipe-static-image',
        },
      },
    },
    ...overrides,
  };
}

function createSnapshot(
  overrides: Partial<MultiModelComparisonSnapshot> = {}
): MultiModelComparisonSnapshot {
  return {
    captureSource: 'camera',
    photoTimestampMs: 1733800000000,
    availability: { kind: 'enabled' },
    predictions: createPredictions(),
    selection: {
      kind: 'adopted',
      modelId: 'cooking_method_9class',
      selectedMealNameRank: 1,
    },
    selectionChangesCount: 1,
    visitedModels: ['cooking_method_9class'],
    draftTracking: {
      mealNameAutoFilledValue: '焼き魚',
      mealNameSkippedManual: false,
      selectedMealNameRank: 1,
      cuisineAutoFilledValue: '和食',
      cuisineSkippedManual: false,
      noteDraftAutoFilledValue: null,
      noteDraftSkippedManual: false,
      noteDraftManualAppended: false,
      noteDraftRolledBackOnSwitch: false,
    },
    ...overrides,
  };
}

describe('aiComparisonOutcome', () => {
  test('computes normalized Levenshtein similarity', () => {
    expect(computeNormalizedSimilarity('焼き鮭', '焼き鮭')).toBe(1);
    expect(computeNormalizedSimilarity('焼き魚', '')).toBe(0);
    expect(computeNormalizedSimilarity('焼き鮭', '焼き鮭定食')).toBe(0.6);
  });

  test('marks top-1 kept mealName and kept cuisine accurately', () => {
    const record = buildAiComparisonLogRecord({
      id: 'log-1',
      recordedAt: 1733800001000,
      mealId: 'meal-1',
      finalReview: {
        source: 'camera',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '',
        isHomemade: true,
      },
      snapshot: createSnapshot(),
    });

    expect(record.schemaVersion).toBe(AI_COMPARISON_LOG_SCHEMA_VERSION);
    expect(record.selection.outcome).toBe('adopted_cooking_method_9class');
    expect(record.draftOutcomes.mealName).toEqual({
      status: 'kept_top1',
      autoFilledValue: '焼き魚',
      finalValue: '焼き魚',
      finalWasBlank: false,
      similarity: 1,
    });
    expect(record.draftOutcomes.cuisine).toEqual({
      status: 'kept_as_is',
      autoFilledValue: '和食',
      finalValue: '和食',
    });
    expect(record.draftOutcomes.noteDraft.status).toBe('not_applicable');
  });

  test('marks chip selection (rank > 1) as kept_chip and edited cuisine as edited', () => {
    const record = buildAiComparisonLogRecord({
      id: 'log-2',
      recordedAt: 1733800002000,
      mealId: 'meal-2',
      finalReview: {
        source: 'library',
        mealName: '焼き魚定食',
        cuisineType: 'その他',
        notes: '秘密の手入力メモ photoUri=/private/var/photo.jpg',
        isHomemade: false,
      },
      snapshot: createSnapshot({
        captureSource: 'library',
        selection: {
          kind: 'adopted',
          modelId: 'universal_dining_23class',
          selectedMealNameRank: 2,
        },
        draftTracking: {
          mealNameAutoFilledValue: '焼き魚定食',
          mealNameSkippedManual: false,
          selectedMealNameRank: 2,
          cuisineAutoFilledValue: '和食',
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: null,
          noteDraftSkippedManual: false,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });

    expect(record.captureSource).toBe('library');
    expect(record.selection.outcome).toBe('adopted_universal_dining_23class');
    expect(record.draftOutcomes.mealName.status).toBe('kept_chip');
    expect(record.draftOutcomes.cuisine).toEqual({
      status: 'edited',
      autoFilledValue: '和食',
      finalValue: 'その他',
    });

    // Privacy check: raw user notes text & photoUri must never leak into JSONL payload.
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain('秘密の手入力メモ');
    expect(serialized).not.toContain('/private/var/photo.jpg');
    expect(Buffer.byteLength(serialized, 'utf8')).toBeLessThan(2500);
  });

  test('tracks personal_dual_dish noteDraft outcomes: kept_as_is, edited_appended, edited_modified, deleted, skipped_manual_exists, manual_appended_after_skip', () => {
    const basePersonal = createSnapshot({
      selection: {
        kind: 'adopted',
        modelId: 'personal_dual_dish',
        selectedMealNameRank: 1,
      },
      draftTracking: {
        mealNameAutoFilledValue: '焼き鮭',
        mealNameSkippedManual: false,
        selectedMealNameRank: 1,
        cuisineAutoFilledValue: '和食',
        cuisineSkippedManual: false,
        noteDraftAutoFilledValue: '主菜: 焼き鮭 / 副菜: 味噌汁',
        noteDraftSkippedManual: false,
        noteDraftManualAppended: false,
        noteDraftRolledBackOnSwitch: false,
      },
    });

    const kept = buildAiComparisonLogRecord({
      id: 'n1',
      recordedAt: 1,
      mealId: 'm1',
      finalReview: {
        source: 'camera',
        mealName: '焼き鮭',
        cuisineType: '和食',
        notes: '主菜: 焼き鮭 / 副菜: 味噌汁',
        isHomemade: true,
      },
      snapshot: basePersonal,
    });
    expect(kept.draftOutcomes.noteDraft.status).toBe('kept_as_is');
    expect(kept.draftOutcomes.noteDraft.similarity).toBe(1);

    const appended = buildAiComparisonLogRecord({
      id: 'n2',
      recordedAt: 2,
      mealId: 'm2',
      finalReview: {
        source: 'camera',
        mealName: '焼き鮭',
        cuisineType: '和食',
        notes: '主菜: 焼き鮭 / 副菜: 味噌汁 ごはん少なめ',
        isHomemade: true,
      },
      snapshot: basePersonal,
    });
    expect(appended.draftOutcomes.noteDraft.status).toBe('edited_appended');
    expect(appended.draftOutcomes.noteDraft.similarity).toBeGreaterThan(0.5);

    const modified = buildAiComparisonLogRecord({
      id: 'n3',
      recordedAt: 3,
      mealId: 'm3',
      finalReview: {
        source: 'camera',
        mealName: '塩鮭定食',
        cuisineType: '和食',
        notes: '外食の鮭定食',
        isHomemade: false,
      },
      snapshot: basePersonal,
    });
    expect(modified.draftOutcomes.mealName.status).toBe('edited');
    expect(modified.draftOutcomes.noteDraft.status).toBe('edited_modified');

    const deleted = buildAiComparisonLogRecord({
      id: 'n4',
      recordedAt: 4,
      mealId: 'm4',
      finalReview: {
        source: 'camera',
        mealName: '',
        cuisineType: '',
        notes: '',
        isHomemade: true,
      },
      snapshot: basePersonal,
    });
    expect(deleted.draftOutcomes.mealName.status).toBe('deleted');
    expect(deleted.draftOutcomes.cuisine.status).toBe('deleted');
    expect(deleted.draftOutcomes.noteDraft.status).toBe('deleted');

    const skippedManual = buildAiComparisonLogRecord({
      id: 'n5',
      recordedAt: 5,
      mealId: 'm5',
      finalReview: {
        source: 'camera',
        mealName: '手入力タイトル',
        cuisineType: '洋食',
        notes: '手入力メモ',
        isHomemade: true,
      },
      snapshot: createSnapshot({
        selection: {
          kind: 'adopted',
          modelId: 'personal_dual_dish',
          selectedMealNameRank: null,
        },
        draftTracking: {
          mealNameAutoFilledValue: null,
          mealNameSkippedManual: true,
          selectedMealNameRank: null,
          cuisineAutoFilledValue: null,
          cuisineSkippedManual: true,
          noteDraftAutoFilledValue: null,
          noteDraftSkippedManual: true,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(skippedManual.draftOutcomes.mealName.status).toBe('skipped_manual_exists');
    expect(skippedManual.draftOutcomes.cuisine.status).toBe('skipped_manual_exists');
    expect(skippedManual.draftOutcomes.noteDraft.status).toBe('skipped_manual_exists');

    const manualAppended = buildAiComparisonLogRecord({
      id: 'n6',
      recordedAt: 6,
      mealId: 'm6',
      finalReview: {
        source: 'camera',
        mealName: '手入力タイトル',
        cuisineType: '和食',
        notes: '既存メモ\n主菜: 焼き鮭 / 副菜: 味噌汁',
        isHomemade: true,
      },
      snapshot: createSnapshot({
        selection: {
          kind: 'adopted',
          modelId: 'personal_dual_dish',
          selectedMealNameRank: null,
        },
        draftTracking: {
          mealNameAutoFilledValue: null,
          mealNameSkippedManual: true,
          selectedMealNameRank: null,
          cuisineAutoFilledValue: '和食',
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: '主菜: 焼き鮭 / 副菜: 味噌汁',
          noteDraftSkippedManual: false,
          noteDraftManualAppended: true,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(manualAppended.draftOutcomes.noteDraft.status).toBe('manual_appended_after_skip');
  });

  test('distinguishes explicit_none, implicit_none, and rolled_back_on_switch', () => {
    const explicitNone = buildAiComparisonLogRecord({
      id: 'e1',
      recordedAt: 10,
      mealId: 'm10',
      finalReview: {
        source: 'camera',
        mealName: '',
        cuisineType: '',
        notes: '',
        isHomemade: false,
      },
      snapshot: createSnapshot({
        selection: { kind: 'explicit_none' },
        selectionChangesCount: 2,
        visitedModels: ['personal_dual_dish'],
        draftTracking: {
          mealNameAutoFilledValue: null,
          mealNameSkippedManual: false,
          selectedMealNameRank: null,
          cuisineAutoFilledValue: null,
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: null,
          noteDraftSkippedManual: false,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: true,
        },
      }),
    });
    expect(explicitNone.selection.outcome).toBe('explicit_none');
    expect(explicitNone.draftOutcomes.mealName.status).toBe('blank_auto_named');
    expect(explicitNone.draftOutcomes.cuisine.status).toBe('unset');
    expect(explicitNone.draftOutcomes.noteDraft.status).toBe('rolled_back_on_switch');
    expect(explicitNone.draftOutcomes.noteDraft.wasRolledBackOnSwitch).toBe(true);

    const implicitNone = buildAiComparisonLogRecord({
      id: 'e2',
      recordedAt: 11,
      mealId: 'm11',
      finalReview: {
        source: 'camera',
        mealName: 'オムライス',
        cuisineType: '洋食',
        notes: '',
        isHomemade: false,
      },
      snapshot: createSnapshot({
        selection: { kind: 'unselected' },
        selectionChangesCount: 0,
        visitedModels: [],
        draftTracking: {
          mealNameAutoFilledValue: null,
          mealNameSkippedManual: false,
          selectedMealNameRank: null,
          cuisineAutoFilledValue: null,
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: null,
          noteDraftSkippedManual: false,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(implicitNone.selection.outcome).toBe('implicit_none');
    expect(implicitNone.draftOutcomes.mealName.status).toBe('manual_only');
    expect(implicitNone.draftOutcomes.cuisine.status).toBe('manual_only');
    expect(implicitNone.recordOrigin).toBe('capture_only');
    expect(implicitNone.editedAfterCapture).toBe(false);
    expect(implicitNone.editedAt).toBeNull();
    expect(implicitNone.editCount).toBe(0);
    expect(implicitNone.initialSelectionOutcome).toBeNull();
  });

  test('supports edit overwrite provenance and edit-only provenance without leaking raw text', () => {
    const overwritten = buildAiComparisonLogRecord({
      id: 'edit-log-1',
      recordedAt: 1733800000000,
      mealId: 'meal-200',
      finalReview: {
        source: 'camera',
        mealName: '焼き鮭',
        cuisineType: '和食',
        notes: '非公開メモ /private/var/test.jpg',
        isHomemade: true,
      },
      snapshot: createSnapshot(),
      recordOrigin: 'capture_overwritten_by_edit',
      editedAfterCapture: true,
      editedAt: 1733800500000,
      editCount: 2,
      initialSelectionOutcome: 'explicit_none',
    });

    expect(overwritten.recordOrigin).toBe('capture_overwritten_by_edit');
    expect(overwritten.editedAfterCapture).toBe(true);
    expect(overwritten.editedAt).toBe(1733800500000);
    expect(overwritten.editCount).toBe(2);
    expect(overwritten.initialSelectionOutcome).toBe('explicit_none');
    expect(overwritten.captureSource).toBe('camera');

    const editOnly = buildAiComparisonLogRecord({
      id: 'edit-log-2',
      recordedAt: 1733800600000,
      mealId: 'meal-legacy-1',
      finalReview: {
        source: 'edit',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '',
        isHomemade: false,
      },
      snapshot: createSnapshot(),
      recordOrigin: 'edit_only_no_capture_log',
      editedAfterCapture: true,
      editedAt: 1733800600000,
      editCount: 1,
      initialSelectionOutcome: null,
    });

    expect(editOnly.captureSource).toBe('edit');
    expect(editOnly.recordOrigin).toBe('edit_only_no_capture_log');
    expect(editOnly.initialSelectionOutcome).toBeNull();
    const serialized = JSON.stringify(overwritten);
    expect(serialized).not.toContain('非公開メモ');
    expect(serialized).not.toContain('/private/var/test.jpg');
    expect(Buffer.byteLength(serialized, 'utf8')).toBeLessThan(2500);
  });

  test('keeps predictions backward-compatible without gemini_flash_lite when Gemini is disabled', () => {
    const record = buildAiComparisonLogRecord({
      id: 'legacy-3model-1',
      recordedAt: 1733800700000,
      mealId: 'meal-3model-1',
      finalReview: {
        source: 'camera',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '',
        isHomemade: true,
      },
      snapshot: createSnapshot(),
    });

    expect(Object.keys(record.predictions)).toEqual([
      'cooking_method_9class',
      'universal_dining_23class',
      'personal_dual_dish',
    ]);
    expect('gemini_flash_lite' in record.predictions).toBe(false);
  });

  test('records optional gemini_flash_lite predictions, errors, and noteDraft outcomes without leaking secrets or notes', () => {
    const predictionsWithGemini: ComparisonPredictionsMapInput = {
      ...createPredictions(),
      gemini_flash_lite: {
        modelId: 'gemini_flash_lite',
        modelVersion: 'gemini-3.5-flash-lite',
        status: 'success',
        latencyMs: 620,
        errorCode: null,
        errorMessage: null,
        topRawLabels: null,
        derivedScene: null,
        suggestions: {
          source: 'gemini-flash-lite',
          mealNames: [
            {
              value: 'サバの味噌煮定食',
              label: 'サバの味噌煮定食',
              confidence: 0.94,
              source: 'gemini-flash-lite',
            },
          ],
          cuisineTypes: [
            {
              value: '和食',
              label: '和食',
              confidence: 0.94,
              source: 'gemini-flash-lite',
            },
          ],
          noteDraft: {
            value: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
            label: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
            confidence: 0.94,
            source: 'gemini-flash-lite',
          },
        },
      },
    };

    const makeGeminiSnapshot = (
      overrides: Partial<ComparisonSnapshotInput> = {}
    ): ComparisonSnapshotInput => ({
      ...createSnapshot(),
      predictions: predictionsWithGemini,
      selection: {
        kind: 'adopted',
        modelId: 'gemini_flash_lite',
        selectedMealNameRank: 1,
      },
      visitedModels: ['gemini_flash_lite'],
      draftTracking: {
        mealNameAutoFilledValue: 'サバの味噌煮定食',
        mealNameSkippedManual: false,
        selectedMealNameRank: 1,
        cuisineAutoFilledValue: '和食',
        cuisineSkippedManual: false,
        noteDraftAutoFilledValue: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
        noteDraftSkippedManual: false,
        noteDraftManualAppended: false,
        noteDraftRolledBackOnSwitch: false,
      },
      ...overrides,
    });

    const keptRecord = buildAiComparisonLogRecord({
      id: 'g-kept',
      recordedAt: 1,
      mealId: 'gm-1',
      finalReview: {
        source: 'camera',
        mealName: 'サバの味噌煮定食',
        cuisineType: '和食',
        notes: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
        isHomemade: false,
      },
      snapshot: makeGeminiSnapshot(),
    });
    expect(keptRecord.schemaVersion).toBe(1);
    expect(keptRecord.selection.outcome).toBe('adopted_gemini_flash_lite');
    expect(keptRecord.selection.adoptedModelId).toBe('gemini_flash_lite');
    expect(keptRecord.predictions.gemini_flash_lite).toEqual({
      modelVersion: 'gemini-3.5-flash-lite',
      status: 'success',
      latencyMs: 620,
      topRawLabels: null,
      suggestedMealNames: ['サバの味噌煮定食'],
      suggestedCuisineType: '和食',
      suggestedNoteDraft: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
    });
    expect(keptRecord.draftOutcomes.noteDraft.status).toBe('kept_as_is');

    const appendedRecord = buildAiComparisonLogRecord({
      id: 'g-app',
      recordedAt: 2,
      mealId: 'gm-2',
      finalReview: {
        source: 'camera',
        mealName: 'サバの味噌煮定食',
        cuisineType: '和食',
        notes: '主菜はサバの味噌煮、副菜にほうれん草のおひたし（秘密メモ）',
        isHomemade: false,
      },
      snapshot: makeGeminiSnapshot(),
    });
    expect(appendedRecord.draftOutcomes.noteDraft.status).toBe('edited_appended');
    expect(JSON.stringify(appendedRecord)).not.toContain('秘密メモ');

    const modifiedRecord = buildAiComparisonLogRecord({
      id: 'g-mod',
      recordedAt: 3,
      mealId: 'gm-3',
      finalReview: {
        source: 'camera',
        mealName: 'サバの味噌煮',
        cuisineType: '和食',
        notes: '完全に書き換えたメモ',
        isHomemade: false,
      },
      snapshot: makeGeminiSnapshot(),
    });
    expect(modifiedRecord.draftOutcomes.noteDraft.status).toBe('edited_modified');

    const deletedRecord = buildAiComparisonLogRecord({
      id: 'g-del',
      recordedAt: 4,
      mealId: 'gm-4',
      finalReview: {
        source: 'camera',
        mealName: '',
        cuisineType: '',
        notes: '',
        isHomemade: false,
      },
      snapshot: makeGeminiSnapshot(),
    });
    expect(deletedRecord.draftOutcomes.noteDraft.status).toBe('deleted');

    const skippedRecord = buildAiComparisonLogRecord({
      id: 'g-skip',
      recordedAt: 5,
      mealId: 'gm-5',
      finalReview: {
        source: 'camera',
        mealName: '手入力料理',
        cuisineType: '洋食',
        notes: '手入力メモ',
        isHomemade: true,
      },
      snapshot: makeGeminiSnapshot({
        draftTracking: {
          mealNameAutoFilledValue: null,
          mealNameSkippedManual: true,
          selectedMealNameRank: null,
          cuisineAutoFilledValue: null,
          cuisineSkippedManual: true,
          noteDraftAutoFilledValue: null,
          noteDraftSkippedManual: true,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(skippedRecord.draftOutcomes.noteDraft.status).toBe('skipped_manual_exists');

    const manualAppendedRecord = buildAiComparisonLogRecord({
      id: 'g-mapp',
      recordedAt: 6,
      mealId: 'gm-6',
      finalReview: {
        source: 'camera',
        mealName: '手入力料理',
        cuisineType: '和食',
        notes: '既存メモ\n\n主菜はサバの味噌煮、副菜にほうれん草のおひたし',
        isHomemade: true,
      },
      snapshot: makeGeminiSnapshot({
        draftTracking: {
          mealNameAutoFilledValue: null,
          mealNameSkippedManual: true,
          selectedMealNameRank: null,
          cuisineAutoFilledValue: '和食',
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
          noteDraftSkippedManual: false,
          noteDraftManualAppended: true,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(manualAppendedRecord.draftOutcomes.noteDraft.status).toBe('manual_appended_after_skip');

    const rolledBackRecord = buildAiComparisonLogRecord({
      id: 'g-rb',
      recordedAt: 7,
      mealId: 'gm-7',
      finalReview: {
        source: 'camera',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '',
        isHomemade: true,
      },
      snapshot: makeGeminiSnapshot({
        selection: {
          kind: 'adopted',
          modelId: 'cooking_method_9class',
          selectedMealNameRank: 1,
        },
        draftTracking: {
          mealNameAutoFilledValue: '焼き魚',
          mealNameSkippedManual: false,
          selectedMealNameRank: 1,
          cuisineAutoFilledValue: '和食',
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: '主菜はサバの味噌煮、副菜にほうれん草のおひたし',
          noteDraftSkippedManual: false,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: true,
        },
      }),
    });
    expect(rolledBackRecord.draftOutcomes.noteDraft.status).toBe('rolled_back_on_switch');

    const errorGeminiRecord = buildAiComparisonLogRecord({
      id: 'g-err',
      recordedAt: 8,
      mealId: 'gm-8',
      finalReview: {
        source: 'camera',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '',
        isHomemade: true,
      },
      snapshot: {
        ...createSnapshot(),
        predictions: {
          ...createPredictions(),
          gemini_flash_lite: {
            modelId: 'gemini_flash_lite',
            modelVersion: 'gemini-3.5-flash-lite',
            status: 'error',
            latencyMs: 500,
            errorCode: 'E_GEMINI_AUTH',
            errorMessage: 'API key AIzaSySecretShouldNeverBeLogged rejected',
            topRawLabels: null,
            derivedScene: null,
            suggestions: {
              source: 'gemini-flash-lite',
              mealNames: [],
              cuisineTypes: [],
              noteDraft: null,
            },
          },
        },
      },
    });
    expect(errorGeminiRecord.predictions.gemini_flash_lite).toEqual({
      modelVersion: 'gemini-3.5-flash-lite',
      status: 'error',
      latencyMs: 500,
      errorCode: 'E_GEMINI_AUTH',
      errorMessage: 'API key [MASKED_SECRET] rejected',
      topRawLabels: null,
      suggestedMealNames: [],
      suggestedCuisineType: null,
      suggestedNoteDraft: null,
    });
    expect(JSON.stringify(errorGeminiRecord)).not.toContain('AIzaSySecretShouldNeverBeLogged');

    const httpErrorRecord = buildAiComparisonLogRecord({
      id: 'log-gemini-http-error',
      recordedAt: 1733900001000,
      mealId: 'meal-gemini-http-error',
      finalReview: {
        source: 'camera',
        mealName: '',
        cuisineType: 'その他',
        notes: '',
        isHomemade: false,
      },
      snapshot: {
        ...createSnapshot(),
        predictions: {
          ...createPredictions(),
          gemini_flash_lite: {
            modelId: 'gemini_flash_lite',
            modelVersion: 'gemini-3.5-flash-lite',
            status: 'error',
            latencyMs: 539,
            errorCode: 'E_GEMINI_HTTP',
            errorMessage: 'HTTP 400: INVALID_ARGUMENT: Bad schema for url?key=secret123',
            topRawLabels: null,
            derivedScene: null,
            suggestions: {
              source: 'gemini-flash-lite',
              mealNames: [],
              cuisineTypes: [],
              noteDraft: null,
            },
          },
        },
      },
    });
    expect(httpErrorRecord.predictions.gemini_flash_lite?.errorCode).toBe('E_GEMINI_HTTP');
    expect(httpErrorRecord.predictions.gemini_flash_lite?.errorMessage).toBe(
      'HTTP 400: INVALID_ARGUMENT: Bad schema for url?key=[MASKED_SECRET]'
    );
    expect(JSON.stringify(httpErrorRecord)).not.toContain('secret123');

    const localPredictions = createPredictions();
    localPredictions.cooking_method_9class = {
      ...localPredictions.cooking_method_9class,
      status: 'error',
      errorCode: 'E_RUN_FAILED',
      errorMessage: 'Native exception with file:///data/user/0/meal.jpg',
    };
    const localErrorRecord = buildAiComparisonLogRecord({
      id: 'log-local-error-no-message',
      recordedAt: 1733900002000,
      mealId: 'meal-local-error-no-message',
      finalReview: {
        source: 'camera',
        mealName: '',
        cuisineType: 'その他',
        notes: '',
        isHomemade: false,
      },
      snapshot: {
        ...createSnapshot(),
        predictions: localPredictions,
      },
    });
    expect(localErrorRecord.predictions.cooking_method_9class.errorCode).toBe('E_RUN_FAILED');
    expect(localErrorRecord.predictions.cooking_method_9class.errorMessage).toBeUndefined();
    expect(JSON.stringify(localErrorRecord)).not.toContain('Native exception');
  });

  test('tracks noteDraft outcomes for cooking_method_9class and universal_dining_23class when noteDraft is provided', () => {
    const predictionsWithSingleDrafts = createPredictions();
    predictionsWithSingleDrafts.cooking_method_9class = {
      ...predictionsWithSingleDrafts.cooking_method_9class,
      suggestions: {
        ...predictionsWithSingleDrafts.cooking_method_9class.suggestions,
        noteDraft: {
          value: '焼き魚を中心とした和食の一品です。',
          label: '焼き魚を中心とした和食の一品です。',
          confidence: 0.91,
          source: 'mediapipe-static-image',
        },
      },
    };
    predictionsWithSingleDrafts.universal_dining_23class = {
      ...predictionsWithSingleDrafts.universal_dining_23class,
      suggestions: {
        ...predictionsWithSingleDrafts.universal_dining_23class.suggestions,
        noteDraft: {
          value: '定食を中心とした和食の一品です。',
          label: '定食を中心とした和食の一品です。',
          confidence: 0.85,
          source: 'mediapipe-static-image',
        },
      },
    };

    const cookingKept = buildAiComparisonLogRecord({
      id: 'single-draft-1',
      recordedAt: 1733900003000,
      mealId: 'meal-single-draft-1',
      finalReview: {
        source: 'camera',
        mealName: '焼き魚',
        cuisineType: '和食',
        notes: '焼き魚を中心とした和食の一品です。',
        isHomemade: true,
      },
      snapshot: createSnapshot({
        predictions: predictionsWithSingleDrafts,
        selection: {
          kind: 'adopted',
          modelId: 'cooking_method_9class',
          selectedMealNameRank: 1,
        },
        draftTracking: {
          mealNameAutoFilledValue: '焼き魚',
          mealNameSkippedManual: false,
          selectedMealNameRank: 1,
          cuisineAutoFilledValue: '和食',
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: '焼き魚を中心とした和食の一品です。',
          noteDraftSkippedManual: false,
          noteDraftManualAppended: false,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(cookingKept.predictions.cooking_method_9class.suggestedNoteDraft).toBe(
      '焼き魚を中心とした和食の一品です。'
    );
    expect(cookingKept.draftOutcomes.noteDraft.status).toBe('kept_as_is');
    expect(cookingKept.draftOutcomes.noteDraft.similarity).toBe(1);

    const universalAppended = buildAiComparisonLogRecord({
      id: 'single-draft-2',
      recordedAt: 1733900004000,
      mealId: 'meal-single-draft-2',
      finalReview: {
        source: 'camera',
        mealName: '定食',
        cuisineType: '和食',
        notes: '既存のメモ\n\n定食を中心とした和食の一品です。',
        isHomemade: false,
      },
      snapshot: createSnapshot({
        predictions: predictionsWithSingleDrafts,
        selection: {
          kind: 'adopted',
          modelId: 'universal_dining_23class',
          selectedMealNameRank: 1,
        },
        draftTracking: {
          mealNameAutoFilledValue: '定食',
          mealNameSkippedManual: false,
          selectedMealNameRank: 1,
          cuisineAutoFilledValue: '和食',
          cuisineSkippedManual: false,
          noteDraftAutoFilledValue: '定食を中心とした和食の一品です。',
          noteDraftSkippedManual: false,
          noteDraftManualAppended: true,
          noteDraftRolledBackOnSwitch: false,
        },
      }),
    });
    expect(universalAppended.predictions.universal_dining_23class.suggestedNoteDraft).toBe(
      '定食を中心とした和食の一品です。'
    );
    expect(universalAppended.draftOutcomes.noteDraft.status).toBe('manual_appended_after_skip');
  });
});
