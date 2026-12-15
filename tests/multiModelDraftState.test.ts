import { createEmptyMultiModelPredictions } from '../src/ai/mealInputAssist';
import type {
  CaptureReviewState,
  MultiModelPredictionsMap,
} from '../src/domain/ai/multiModelAssistTypes';
import {
  createEmptyAiAppliedSnapshot,
  INITIAL_DRAFT_TRACKING,
  transitionAdoptModel,
  transitionAppendSkippedNoteDraft,
  transitionSelectCuisineChip,
  transitionSelectMealNameChip,
  transitionSelectNone,
  type MultiModelDraftSessionState,
} from '../src/domain/ai/multiModelDraftState';

function createReview(overrides: Partial<CaptureReviewState> = {}): CaptureReviewState {
  return {
    source: 'camera',
    photoUri: 'file:///tmp/capture-1.jpg',
    width: 1080,
    height: 1440,
    capturedAtMs: 1796870400000,
    mealName: '',
    cuisineType: '',
    notes: '',
    locationName: '',
    isHomemade: false,
    ...overrides,
  };
}

function createPredictions(): MultiModelPredictionsMap {
  const predictions = createEmptyMultiModelPredictions('success');
  predictions.cooking_method_9class.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: null,
    mealNames: [
      { value: '魚料理', label: '魚料理', confidence: 0.75, source: 'mediapipe-static-image' },
      { value: '煮物', label: '煮物', confidence: 0.25, source: 'mediapipe-static-image' },
    ],
    cuisineTypes: [
      { value: '和食', label: '和食', confidence: 0.75, source: 'mediapipe-static-image' },
    ],
  };
  predictions.personal_dual_dish.suggestions = {
    source: 'mediapipe-static-image',
    noteDraft: {
      value: '焼き魚定食と味噌汁のセット',
      label: '焼き魚定食と味噌汁のセット',
      confidence: 0.8,
      source: 'mediapipe-static-image',
    },
    mealNames: [
      {
        value: '焼き魚定食',
        label: '焼き魚定食',
        confidence: 0.8,
        source: 'mediapipe-static-image',
      },
    ],
    cuisineTypes: [
      { value: '洋食', label: '洋食', confidence: 0.8, source: 'mediapipe-static-image' },
    ],
  };
  return predictions;
}

function createInitialState(): MultiModelDraftSessionState {
  return {
    selection: { kind: 'unselected' },
    draftTracking: INITIAL_DRAFT_TRACKING,
    aiApplied: createEmptyAiAppliedSnapshot(),
    restoreBeforeAi: createEmptyAiAppliedSnapshot(),
    appliedMetadata: null,
    selectionChangesCount: 0,
    visitedModels: [],
  };
}

function applyChanges(
  review: CaptureReviewState,
  changes: Array<{ field: string; value: string }>
): CaptureReviewState {
  return changes.reduce<CaptureReviewState>(
    (acc, change) => ({ ...acc, [change.field]: change.value }),
    review
  );
}

describe('multiModelDraftState', () => {
  it('adopts top-1 fields, tracks visitedModels/changesCount, and rolls back untouched fields when switching or selecting none', () => {
    const predictions = createPredictions();
    let review = createReview();
    let state = createInitialState();

    const adoptedDual = transitionAdoptModel({
      modelId: 'personal_dual_dish',
      captureReview: review,
      predictions,
      state,
    });
    expect(adoptedDual).not.toBeNull();
    review = applyChanges(review, adoptedDual!.changes);
    state = adoptedDual!;

    expect(review.mealName).toBe('焼き魚定食');
    expect(review.cuisineType).toBe('洋食');
    expect(review.notes).toBe('焼き魚定食と味噌汁のセット');
    expect(state.selection).toEqual({
      kind: 'adopted',
      modelId: 'personal_dual_dish',
      selectedMealNameRank: 1,
    });
    expect(state.visitedModels).toEqual(['personal_dual_dish']);
    expect(state.selectionChangesCount).toBe(1);
    expect(state.appliedMetadata?.appliedFields).toEqual(['mealName', 'cuisineType', 'notes']);

    // Switch to cooking_method_9class (no noteDraft) -> rolls back noteDraft
    const adopted9Class = transitionAdoptModel({
      modelId: 'cooking_method_9class',
      captureReview: review,
      predictions,
      state,
    });
    expect(adopted9Class).not.toBeNull();
    review = applyChanges(review, adopted9Class!.changes);
    state = adopted9Class!;

    expect(review.mealName).toBe('魚料理');
    expect(review.cuisineType).toBe('和食');
    expect(review.notes).toBe('');
    expect(state.draftTracking.noteDraftRolledBackOnSwitch).toBe(true);
    expect(state.visitedModels).toEqual(['personal_dual_dish', 'cooking_method_9class']);
    expect(state.selectionChangesCount).toBe(2);

    // Selecting the same model again does not increment selectionChangesCount
    const reAdopted9Class = transitionAdoptModel({
      modelId: 'cooking_method_9class',
      captureReview: review,
      predictions,
      state,
    });
    expect(reAdopted9Class!.selectionChangesCount).toBe(2);

    // Explicit none restores pre-AI empty values
    const noneResult = transitionSelectNone({ captureReview: review, state });
    review = applyChanges(review, noneResult.changes);
    expect(review.mealName).toBe('');
    expect(review.cuisineType).toBe('');
    expect(noneResult.selection).toEqual({ kind: 'explicit_none' });
    expect(noneResult.appliedMetadata).toBeNull();
  });

  it('protects user-entered fields from overwrite and supports chip updates + appendSkippedNoteDraft', () => {
    const predictions = createPredictions();
    let review = createReview({
      mealName: '手入力料理',
      cuisineType: '中華',
      notes: '既存の手書きメモ',
    });
    let state = createInitialState();

    const adopted = transitionAdoptModel({
      modelId: 'personal_dual_dish',
      captureReview: review,
      predictions,
      state,
    })!;
    expect(adopted.changes).toEqual([]);
    expect(adopted.draftTracking.mealNameSkippedManual).toBe(true);
    expect(adopted.draftTracking.cuisineSkippedManual).toBe(true);
    expect(adopted.draftTracking.noteDraftSkippedManual).toBe(true);
    state = adopted;

    // Chip selection updates value and records manual value for selectNone rollback
    const chipSelected = transitionSelectMealNameChip({
      suggestion: {
        value: 'サバ味噌定食',
        label: 'サバ味噌定食',
        confidence: 0.9,
        source: 'mediapipe-static-image',
      },
      rank: 2,
      captureReview: review,
      state,
    })!;
    review = applyChanges(review, chipSelected.changes);
    state = chipSelected;
    expect(review.mealName).toBe('サバ味噌定食');
    expect(state.selection).toEqual({
      kind: 'adopted',
      modelId: 'personal_dual_dish',
      selectedMealNameRank: 2,
    });

    const cuisineSelected = transitionSelectCuisineChip({
      suggestion: {
        value: '和食',
        label: '和食',
        confidence: 0.9,
        source: 'mediapipe-static-image',
      },
      captureReview: review,
      state,
    })!;
    review = applyChanges(review, cuisineSelected.changes);
    state = cuisineSelected;
    expect(review.cuisineType).toBe('和食');

    // Append skipped noteDraft appends once and avoids duplicate append
    const appended = transitionAppendSkippedNoteDraft({
      captureReview: review,
      predictions,
      state,
    })!;
    review = applyChanges(review, appended.changes);
    state = appended;
    expect(review.notes).toBe('既存の手書きメモ\n\n焼き魚定食と味噌汁のセット');
    expect(state.draftTracking.noteDraftManualAppended).toBe(true);

    const appendedAgain = transitionAppendSkippedNoteDraft({
      captureReview: review,
      predictions,
      state,
    })!;
    expect(appendedAgain.changes).toEqual([]);

    // selectNone restores pre-chip manual mealName/cuisineType while keeping appended manual notes
    const rolledBack = transitionSelectNone({ captureReview: review, state });
    review = applyChanges(review, rolledBack.changes);
    expect(review.mealName).toBe('手入力料理');
    expect(review.cuisineType).toBe('中華');
    expect(review.notes).toBe('既存の手書きメモ\n\n焼き魚定食と味噌汁のセット');
  });

  it('ignores non-adoptable models and null-review edge cases safely', () => {
    const emptyPredictions = createEmptyMultiModelPredictions('idle');
    const state = createInitialState();

    expect(
      transitionAdoptModel({
        modelId: 'cooking_method_9class',
        captureReview: createReview(),
        predictions: emptyPredictions,
        state,
      })
    ).toBeNull();

    expect(
      transitionSelectMealNameChip({
        suggestion: { value: 'x', label: 'x', source: 'mediapipe-static-image' },
        rank: 1,
        captureReview: null,
        state,
      })
    ).toBeNull();

    expect(
      transitionAppendSkippedNoteDraft({
        captureReview: null,
        predictions: createPredictions(),
        state: {
          ...state,
          selection: { kind: 'adopted', modelId: 'personal_dual_dish', selectedMealNameRank: 1 },
        },
      })
    ).toBeNull();
  });
});
