import React from 'react';
import { Alert, NativeModules, Platform, Share } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Sharing from 'expo-sharing';
import {
  canNavigateMealDetail,
  createMealDetailViewerPhotos,
  getAdjacentMealIndex,
  getMealDetailViewerPhotoIndex,
  MealDetailScreen,
} from '../src/screens/RecordsScreen/MealDetailScreen';
import type { RootStackParamList } from '../src/navigation/types';
import { MealService } from '../src/database/services/MealService';
import { aiComparisonLogRepository } from '../src/database/services/aiComparisonLogRepository';
import {
  useMultiModelCaptureAssist,
  type MultiModelAssistAvailability,
  type MultiModelComparisonSnapshot,
  type MultiModelSelectionState,
} from '../src/hooks/cameraCapture/useMultiModelCaptureAssist';
import {
  createEmptyGeminiPredictionEntry,
  createEmptyMultiModelPredictions,
  type MultiModelPredictionsMap,
} from '../src/ai/mealInputAssist/multiModelMealAssistRunner';
import {
  deleteMealPhotoFileIfSafe,
  rotateMealPhotoClockwise,
} from '../src/utils/mealPhotoRotation';
import { requestMealThumbnail } from '../src/media/mealThumbnail';
import * as MealShareModule from '../src/media/mealShare';
import type {
  AppliedMealInputAssistMetadata,
  MealInputAssistCuisineSuggestion,
  MealInputAssistTextSuggestion,
} from '../src/ai/mealInputAssist';

jest.mock('../src/media/mealThumbnail', () => ({
  requestMealThumbnail: jest.fn(),
}));

jest.mock('../src/database/services/MealService', () => ({
  MealService: {
    updateMeal: jest.fn(),
    softDeleteMeal: jest.fn(),
  },
}));

jest.mock('../src/database/services/aiComparisonLogRepository', () => ({
  aiComparisonLogRepository: {
    upsertEditComparisonLogBestEffort: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../src/hooks/cameraCapture/useMultiModelCaptureAssist', () => ({
  useMultiModelCaptureAssist: jest.fn(),
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));

jest.mock('expo-status-bar', () => ({
  StatusBar: () => null,
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'Ionicons',
}));

jest.mock('react-native-reanimated', () => {
  const ReactNative = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: {
      View: ReactNative.View,
    },
    runOnJS: (callback: () => void) => callback,
    useAnimatedStyle: (callback: () => Record<string, unknown>) => callback(),
    useSharedValue: (value: unknown) => ({ value }),
    withSpring: (value: unknown) => value,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const ReactNative = jest.requireActual('react-native');
  const createGesture = () => ({
    onBegin() {
      return this;
    },
    onEnd() {
      return this;
    },
    onUpdate() {
      return this;
    },
  });

  return {
    Gesture: {
      Pan: createGesture,
      Pinch: createGesture,
      Simultaneous: (...gestures: unknown[]) => ({ gestures }),
    },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    GestureHandlerRootView: ReactNative.View,
  };
});

jest.mock('../src/utils/mealPhotoRotation', () => ({
  deleteMealPhotoFileIfSafe: jest.fn(() => Promise.resolve()),
  rotateMealPhotoClockwise: jest.fn(),
}));

type MealDetailProps = NativeStackScreenProps<RootStackParamList, 'MealDetail'>;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const baseMeal = {
  id: 'meal-1',
  uuid: 'meal-1',
  meal_name: '焼き魚定食',
  meal_datetime: new Date('2026-04-12T12:00:00+09:00').getTime(),
  is_homemade: true,
  photo_path: 'file:///full-photo.jpg',
  photo_thumbnail_path: 'file:///thumb-photo.jpg',
  location_name: '自宅',
  cuisine_type: '和食',
  notes: '焼き加減がよかった',
  cooking_level: 'quick' as const,
  is_deleted: false,
  created_at: 1,
  updated_at: 1,
};

type MockMultiModelAiAssistState = {
  availability: MultiModelAssistAvailability;
  hasRun: boolean;
  isRunning: boolean;
  predictions: MultiModelPredictionsMap;
  selection: MultiModelSelectionState;
  prewarmStatus: 'idle' | 'running' | 'success' | 'error';
  appliedMetadata: AppliedMealInputAssistMetadata | null;
  noteDraftSkippedManual: boolean;
  noteDraftManualAppended: boolean;
  comparisonSnapshot: MultiModelComparisonSnapshot | null;
  prewarm: jest.Mock;
  run: jest.Mock;
  retry: jest.Mock;
  adoptModel: jest.Mock;
  selectNone: jest.Mock;
  selectMealNameChip:
    jest.Mock | ((suggestion: MealInputAssistTextSuggestion, rank: number) => void);
  selectCuisineChip: jest.Mock | ((suggestion: MealInputAssistCuisineSuggestion) => void);
  appendSkippedNoteDraft: jest.Mock | (() => void);
};

function createMultiModelSnapshot(
  overrides: Partial<MultiModelComparisonSnapshot> = {}
): MultiModelComparisonSnapshot {
  return {
    captureSource: 'camera',
    photoTimestampMs: baseMeal.meal_datetime,
    availability: { kind: 'enabled' },
    predictions: createEmptyMultiModelPredictions('success'),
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
    ...overrides,
  };
}

function createAiAssistState(
  overrides: Partial<MockMultiModelAiAssistState> = {}
): MockMultiModelAiAssistState {
  const run = jest.fn().mockResolvedValue(undefined);
  return {
    availability: { kind: 'enabled' },
    hasRun: false,
    isRunning: false,
    predictions: createEmptyMultiModelPredictions('idle'),
    selection: { kind: 'unselected' },
    prewarmStatus: 'idle',
    appliedMetadata: null,
    noteDraftSkippedManual: false,
    noteDraftManualAppended: false,
    comparisonSnapshot: createMultiModelSnapshot(),
    prewarm: jest.fn().mockResolvedValue(undefined),
    run,
    retry: run,
    adoptModel: jest.fn(),
    selectNone: jest.fn(),
    selectMealNameChip: jest.fn(),
    selectCuisineChip: jest.fn(),
    appendSkippedNoteDraft: jest.fn(),
    ...overrides,
  };
}

function createProps(overrides: Partial<MealDetailProps> = {}): MealDetailProps {
  return {
    route: {
      key: 'MealDetail-test',
      name: 'MealDetail',
      params: {
        meal: baseMeal,
      },
    },
    navigation: {
      goBack: jest.fn(),
    } as unknown as MealDetailProps['navigation'],
    ...overrides,
  };
}

describe('MealDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    jest.spyOn(console, 'error').mockImplementation(jest.fn());
    jest.spyOn(Share, 'share').mockResolvedValue({
      action: Share.sharedAction,
      activityType: undefined,
    });
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    (Sharing.shareAsync as jest.Mock).mockResolvedValue(undefined);
    (rotateMealPhotoClockwise as jest.Mock).mockResolvedValue('file:///rotated-photo.jpg');
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(createAiAssistState());
    (aiComparisonLogRepository.upsertEditComparisonLogBestEffort as jest.Mock).mockResolvedValue(
      null
    );
    NativeModules.MealShare = undefined;
    Platform.OS = 'ios';
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('adjacent meal helper calculates indexes and boundaries', () => {
    expect(getAdjacentMealIndex(1, 3, 'next')).toBe(2);
    expect(getAdjacentMealIndex(2, 3, 'next')).toBe(2);
    expect(getAdjacentMealIndex(1, 3, 'previous')).toBe(0);
    expect(getAdjacentMealIndex(0, 3, 'previous')).toBe(0);
  });

  test('detail navigation is disabled while edit or share modal is visible', () => {
    expect(canNavigateMealDetail(false, false)).toBe(true);
    expect(canNavigateMealDetail(true, false)).toBe(false);
    expect(canNavigateMealDetail(false, true)).toBe(false);
  });

  test('visible photo navigation buttons move between meals and stop at boundaries', () => {
    const newerMeal = { ...baseMeal, id: 'meal-0', uuid: 'meal-0', meal_name: '最新の食事' };
    const olderMeal = { ...baseMeal, id: 'meal-2', uuid: 'meal-2', meal_name: '古い食事' };

    const { getByTestId, getByText, queryByTestId } = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: baseMeal,
              meals: [newerMeal, baseMeal, olderMeal],
              initialIndex: 1,
            },
          },
        })}
      />
    );

    expect(queryByTestId('meal-detail-photo-left-edge')).toBeNull();
    expect(queryByTestId('meal-detail-photo-right-edge')).toBeNull();
    expect(queryByTestId('meal-detail-photo-edge-feedback')).toBeNull();
    expect(getByText('前の記録')).toBeTruthy();
    expect(getByText('次の記録')).toBeTruthy();

    fireEvent.press(getByTestId('meal-detail-photo-nav-next'));
    expect(getByText('古い食事')).toBeTruthy();

    fireEvent.press(getByTestId('meal-detail-photo-nav-next'));
    expect(getByText('古い食事')).toBeTruthy();

    fireEvent.press(getByTestId('meal-detail-photo-nav-previous'));
    expect(getByText('焼き魚定食')).toBeTruthy();

    fireEvent.press(getByTestId('meal-detail-photo-nav-previous'));
    expect(getByText('最新の食事')).toBeTruthy();

    fireEvent.press(getByTestId('meal-detail-photo-nav-previous'));
    expect(getByText('最新の食事')).toBeTruthy();
  });

  test('detail navigation buttons do not navigate while edit modal is visible', () => {
    const olderMeal = { ...baseMeal, id: 'meal-2', uuid: 'meal-2', meal_name: '古い食事' };

    const { getByTestId, queryByText } = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: baseMeal,
              meals: [baseMeal, olderMeal],
              initialIndex: 0,
            },
          },
        })}
      />
    );

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('meal-detail-photo-nav-next'));

    expect(queryByText('古い食事')).toBeNull();
  });

  test('detail navigation buttons do not navigate while share composer is visible', () => {
    const olderMeal = { ...baseMeal, id: 'meal-2', uuid: 'meal-2', meal_name: '古い食事' };

    const { getByTestId, queryByText } = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: baseMeal,
              meals: [baseMeal, olderMeal],
              initialIndex: 0,
            },
          },
        })}
      />
    );

    fireEvent.press(getByTestId('meal-detail-share-button'));
    fireEvent.press(getByTestId('meal-detail-photo-nav-next'));

    expect(queryByText('古い食事')).toBeNull();
  });

  test('falls back to the route meal when the meals param is empty', () => {
    const { getByText, queryByText } = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: baseMeal,
              meals: [],
              initialIndex: 5,
            },
          },
        })}
      />
    );

    expect(getByText('焼き魚定食')).toBeTruthy();
    expect(queryByText('1 / 0')).toBeNull();
  });

  test('shows the larger detail image using photo_path first', () => {
    const { getByTestId } = render(<MealDetailScreen {...createProps()} />);

    expect(getByTestId('meal-detail-image').props.source).toEqual({
      uri: 'file:///full-photo.jpg',
    });
  });

  test('opens and closes the fullscreen photo viewer from the detail image', () => {
    const { getByTestId, queryByTestId } = render(<MealDetailScreen {...createProps()} />);

    expect(queryByTestId('meal-photo-viewer-container')).toBeNull();

    fireEvent.press(getByTestId('meal-detail-image-button'));

    expect(getByTestId('meal-photo-viewer-container')).toBeTruthy();
    expect(getByTestId('meal-photo-viewer-image').props.source).toEqual({
      uri: 'file:///full-photo.jpg',
    });

    fireEvent.press(getByTestId('meal-photo-viewer-close-button'));

    expect(queryByTestId('meal-photo-viewer-container')).toBeNull();
  });

  test('closes the fullscreen photo viewer through the modal request close handler', () => {
    const { getByTestId, queryByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-image-button'));
    fireEvent(getByTestId('meal-photo-viewer-modal'), 'requestClose');

    expect(queryByTestId('meal-photo-viewer-container')).toBeNull();
  });

  test('does not expose a fullscreen photo action when the meal has no photo', () => {
    const props = createProps({
      route: {
        key: 'MealDetail-test',
        name: 'MealDetail',
        params: {
          meal: {
            ...baseMeal,
            photo_path: '',
            photo_thumbnail_path: undefined,
          },
        },
      },
    });

    const { queryByTestId } = render(<MealDetailScreen {...props} />);

    expect(queryByTestId('meal-detail-image-button')).toBeNull();
    expect(queryByTestId('meal-photo-viewer-container')).toBeNull();
  });

  test('viewer photo helpers preserve the mapping back to detail meal indexes', () => {
    const noPhotoMeal = {
      ...baseMeal,
      id: 'meal-no-photo',
      uuid: 'meal-no-photo',
      meal_name: '写真なし',
      photo_path: '',
      photo_thumbnail_path: undefined,
    };
    const olderMeal = {
      ...baseMeal,
      id: 'meal-2',
      uuid: 'meal-2',
      meal_name: '古い食事',
      photo_path: 'file:///older-full-photo.jpg',
      photo_thumbnail_path: 'file:///older-thumb-photo.jpg',
    };

    const viewerPhotos = createMealDetailViewerPhotos([noPhotoMeal, baseMeal, olderMeal]);

    expect(viewerPhotos.map(photo => photo.mealIndex)).toEqual([1, 2]);
    expect(viewerPhotos.map(photo => photo.uri)).toEqual([
      'file:///full-photo.jpg',
      'file:///older-full-photo.jpg',
    ]);
    expect(getMealDetailViewerPhotoIndex(viewerPhotos, 1)).toBe(0);
    expect(getMealDetailViewerPhotoIndex(viewerPhotos, 2)).toBe(1);
    expect(getMealDetailViewerPhotoIndex(viewerPhotos, 0)).toBe(0);
  });

  test('shows homemade style labels and legacy values safely', () => {
    const firstRender = render(<MealDetailScreen {...createProps()} />);

    expect(firstRender.getByText('自炊スタイル')).toBeTruthy();
    expect(firstRender.getByText('時短')).toBeTruthy();

    firstRender.unmount();

    const secondRender = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: {
                ...baseMeal,
                cooking_level: 'hard' as unknown as typeof baseMeal.cooking_level,
              },
            },
          },
        })}
      />
    );

    expect(secondRender.getByText('本格')).toBeTruthy();
  });

  test('deletes the meal from the detail screen and returns to the list', async () => {
    const props = createProps();
    (MealService.softDeleteMeal as jest.Mock).mockResolvedValue(undefined);

    const { getByTestId } = render(<MealDetailScreen {...props} />);

    fireEvent.press(getByTestId('meal-detail-delete-button'));

    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as {
      text: string;
      onPress?: () => void;
    }[];

    await act(async () => {
      buttons.find(button => button.text === '削除')?.onPress?.();
    });

    expect(MealService.softDeleteMeal).toHaveBeenCalledWith('meal-1');
    expect(props.navigation.goBack).toHaveBeenCalled();
  });

  test('saves the selected homemade style from the edit modal', async () => {
    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...baseMeal,
      cooking_level: 'gourmet',
    });

    const { getAllByText, getByTestId, getByText } = render(
      <MealDetailScreen {...createProps()} />
    );

    fireEvent.press(getByTestId('meal-detail-edit-button'));

    expect(getAllByText('自炊スタイル').length).toBeGreaterThan(0);
    expect(getByTestId('detail-edit-cooking-level-quick')).toBeTruthy();
    expect(getByText('日常')).toBeTruthy();
    expect(getByText('本格')).toBeTruthy();

    fireEvent.press(getByTestId('detail-edit-cooking-level-gourmet'));
    fireEvent.press(getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(MealService.updateMeal).toHaveBeenCalledWith(
        'meal-1',
        expect.objectContaining({
          cooking_level: 'gourmet',
        })
      );
    });
  });

  test('passes null to MealService.updateMeal when optional edit fields are cleared or whitespace-only', async () => {
    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...baseMeal,
      cuisine_type: undefined,
      location_name: undefined,
      notes: undefined,
      is_homemade: false,
      cooking_level: undefined,
    });

    const { getAllByText, getByTestId, getByText } = render(
      <MealDetailScreen {...createProps()} />
    );

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.changeText(getByTestId('detail-edit-location-input'), '   ');
    fireEvent.changeText(getByTestId('detail-edit-notes-input'), '');
    fireEvent.press(getByTestId('detail-edit-cuisine-和食'));
    fireEvent(getByTestId('detail-edit-homemade-switch'), 'valueChange', false);
    fireEvent.press(getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(MealService.updateMeal).toHaveBeenCalledWith('meal-1', {
        meal_name: '焼き魚定食',
        cuisine_type: null,
        location_name: null,
        notes: null,
        is_homemade: false,
        cooking_level: null,
      });
    });

    await waitFor(() => {
      expect(getByText('外食')).toBeTruthy();
      expect(getAllByText('未設定')).toHaveLength(4);
    });
  });

  test('passes null for cooking_level when saving a homemade meal without a selected cooking level', async () => {
    const homemadeNoLevel = {
      ...baseMeal,
      cooking_level: undefined,
    };
    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...homemadeNoLevel,
      location_name: undefined,
      notes: undefined,
    });

    const { getAllByText, getByTestId } = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: homemadeNoLevel,
            },
          },
        })}
      />
    );

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.changeText(getByTestId('detail-edit-location-input'), '');
    fireEvent.changeText(getByTestId('detail-edit-notes-input'), '  \n  ');
    fireEvent.press(getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(MealService.updateMeal).toHaveBeenCalledWith('meal-1', {
        meal_name: '焼き魚定食',
        cuisine_type: '和食',
        location_name: null,
        notes: null,
        is_homemade: true,
        cooking_level: null,
      });
    });

    await waitFor(() => {
      expect(getAllByText('未設定')).toHaveLength(3);
    });
  });

  test('shows an alert and keeps the edit modal open when meal update fails', async () => {
    const error = new Error('update failed: /Users/developer/data/db.sqlite');
    (MealService.updateMeal as jest.Mock).mockRejectedValue(error);

    const { getByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith('エラー', '更新に失敗しました。');
    });

    expect(console.error).toHaveBeenCalledWith(
      'Failed to update meal:',
      expect.objectContaining({
        message: 'update failed: [MASKED_PATH]/db.sqlite',
      })
    );

    // The modal should still be visible because setEditingMeal(null) wasn't called
    expect(getByTestId('detail-edit-save-button')).toBeTruthy();
  });

  test('renders manual 3-model launcher in edit modal, runs on tap, and leaves save/close enabled while running', () => {
    const run = jest.fn().mockResolvedValue(undefined);
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
      createAiAssistState({
        hasRun: false,
        isRunning: false,
        run,
      })
    );

    const { getByTestId, getByText, queryByTestId, rerender } = render(
      <MealDetailScreen {...createProps()} />
    );

    fireEvent.press(getByTestId('meal-detail-edit-button'));

    expect(useMultiModelCaptureAssist).toHaveBeenCalledWith(
      expect.objectContaining({
        autoRun: false,
      })
    );
    expect(getByTestId('detail-edit-ai-assist-section')).toBeTruthy();
    expect(getByText('3モデルで候補を作成')).toBeTruthy();
    expect(queryByTestId('detail-edit-ai-row-cooking_method_9class')).toBeNull();

    fireEvent.press(getByTestId('detail-edit-ai-assist-run-button'));
    expect(run).toHaveBeenCalledTimes(1);

    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
      createAiAssistState({
        hasRun: true,
        isRunning: true,
        predictions: createEmptyMultiModelPredictions('running'),
      })
    );
    rerender(<MealDetailScreen {...createProps()} />);

    expect(getByTestId('detail-edit-save-button').props.accessibilityState).toEqual({
      disabled: false,
    });
    expect(getByTestId('detail-edit-close-button').props.accessibilityState).toEqual({
      disabled: false,
    });
  });

  test('displays 3-model rows, appends skipped noteDraft to existing notes, applies meal/cuisine chips, and upserts log only on save', async () => {
    const predictions = createEmptyMultiModelPredictions('success');
    const noteDraft: MealInputAssistTextSuggestion = {
      value: '主菜: 焼き鮭 / 副菜: 味噌汁',
      label: '主菜: 焼き鮭 / 副菜: 味噌汁',
      confidence: 0.91,
      source: 'mediapipe-static-image',
    };
    const mealNameSuggestion: MealInputAssistTextSuggestion = {
      value: 'ラーメン',
      label: 'ラーメン',
      confidence: 0.95,
      source: 'mediapipe-static-image',
    };
    const cuisineSuggestion: MealInputAssistCuisineSuggestion = {
      value: '中華',
      label: '中華',
      confidence: 0.92,
      source: 'mediapipe-static-image',
    };
    predictions.personal_dual_dish.suggestions = {
      source: 'mediapipe-static-image',
      noteDraft,
      mealNames: [mealNameSuggestion],
      cuisineTypes: [cuisineSuggestion],
    };

    const appendSkippedNoteDraft = jest.fn();
    const selectMealNameChip = jest.fn();
    const selectCuisineChip = jest.fn();
    const snapshot = createMultiModelSnapshot({
      predictions,
      selection: {
        kind: 'adopted',
        modelId: 'personal_dual_dish',
        selectedMealNameRank: 1,
      },
    });

    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...baseMeal,
      meal_name: 'ラーメン',
      cuisine_type: '中華',
      notes: `${baseMeal.notes}\n\n${noteDraft.value}`,
      ai_confidence: 0.95,
      ai_source: 'mediapipe-static-image',
    });

    (useMultiModelCaptureAssist as jest.Mock).mockImplementation(
      ({
        captureReview,
        onCaptureReviewChange,
      }: {
        captureReview: { notes: string } | null;
        onCaptureReviewChange: (field: 'mealName' | 'cuisineType' | 'notes', value: string) => void;
      }) =>
        createAiAssistState({
          hasRun: true,
          predictions,
          selection: {
            kind: 'adopted',
            modelId: 'personal_dual_dish',
            selectedMealNameRank: 1,
          },
          noteDraftSkippedManual: true,
          appliedMetadata: {
            aiSource: 'mediapipe-static-image',
            aiConfidence: 0.95,
            appliedFields: ['mealName', 'cuisineType', 'notes'],
          },
          comparisonSnapshot: snapshot,
          appendSkippedNoteDraft: () => {
            appendSkippedNoteDraft();
            const currentNotes = captureReview?.notes.trim() ?? '';
            onCaptureReviewChange('notes', `${currentNotes}\n\n${noteDraft.value}`);
          },
          selectMealNameChip: (suggestion: MealInputAssistTextSuggestion, rank: number) => {
            selectMealNameChip(suggestion, rank);
            onCaptureReviewChange('mealName', suggestion.value);
          },
          selectCuisineChip: (suggestion: MealInputAssistCuisineSuggestion) => {
            selectCuisineChip(suggestion);
            onCaptureReviewChange('cuisineType', suggestion.value);
          },
        })
    );

    const { getByTestId, getByLabelText } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));

    expect(getByTestId('detail-edit-ai-badge-cooking_method_9class').props.children).toBe(
      '調理法 (9)'
    );
    expect(getByTestId('detail-edit-ai-badge-universal_dining_23class').props.children).toBe(
      '定番料理 (23)'
    );
    expect(getByTestId('detail-edit-ai-badge-personal_dual_dish').props.children).toBe(
      'わたし専用'
    );

    fireEvent.press(getByTestId('detail-edit-ai-notedraft-append-button'));
    fireEvent.press(getByLabelText('料理名をラーメンに設定'));
    fireEvent.press(getByLabelText('ジャンルを中華に設定'));

    const expectedNotes = `${baseMeal.notes}\n\n${noteDraft.value}`;
    await waitFor(() => {
      expect(getByTestId('detail-edit-notes-input').props.value).toBe(expectedNotes);
      expect(getByTestId('detail-edit-meal-name-input').props.value).toBe('ラーメン');
    });

    // DB and comparison log must remain untouched until Save is pressed
    expect(MealService.updateMeal).not.toHaveBeenCalled();
    expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(MealService.updateMeal).toHaveBeenCalledWith(
        'meal-1',
        expect.objectContaining({
          meal_name: 'ラーメン',
          cuisine_type: '中華',
          notes: expectedNotes,
          ai_confidence: 0.95,
          ai_source: 'mediapipe-static-image',
        })
      );
      expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).toHaveBeenCalledWith({
        mealId: 'meal-1',
        finalReview: {
          mealName: 'ラーメン',
          cuisineType: '中華',
          notes: expectedNotes,
          isHomemade: true,
        },
        snapshot,
      });
    });
  });

  test('does not upsert comparison log when saving without running AI or without explicit selection, and succeeds even if upsert fails', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());
    (MealService.updateMeal as jest.Mock).mockResolvedValue(baseMeal);

    // 1. Saved without running AI (hasRun=false) -> no comparison log upsert
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
      createAiAssistState({
        hasRun: false,
        selection: { kind: 'unselected' },
      })
    );
    const { getByTestId, queryByTestId, unmount } = render(<MealDetailScreen {...createProps()} />);
    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(MealService.updateMeal).toHaveBeenCalledTimes(1);
    });
    expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).not.toHaveBeenCalled();
    unmount();

    // 2. Saved after running AI but selection stayed unselected -> no comparison log upsert
    jest.clearAllMocks();
    (MealService.updateMeal as jest.Mock).mockResolvedValue(baseMeal);
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
      createAiAssistState({
        hasRun: true,
        selection: { kind: 'unselected' },
      })
    );
    const screen2 = render(<MealDetailScreen {...createProps()} />);
    fireEvent.press(screen2.getByTestId('meal-detail-edit-button'));
    fireEvent.press(screen2.getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(MealService.updateMeal).toHaveBeenCalledTimes(1);
    });
    expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).not.toHaveBeenCalled();
    screen2.unmount();

    // 3. Saved with explicit_none when upsert throws -> meal update and modal close still succeed
    jest.clearAllMocks();
    (MealService.updateMeal as jest.Mock).mockResolvedValue(baseMeal);
    (
      aiComparisonLogRepository.upsertEditComparisonLogBestEffort as jest.Mock
    ).mockRejectedValueOnce(new Error('comparison db locked'));
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
      createAiAssistState({
        hasRun: true,
        selection: { kind: 'explicit_none' },
        comparisonSnapshot: createMultiModelSnapshot({
          selection: { kind: 'explicit_none' },
        }),
      })
    );

    const screen3 = render(<MealDetailScreen {...createProps()} />);
    fireEvent.press(screen3.getByTestId('meal-detail-edit-button'));
    fireEvent.press(screen3.getByTestId('detail-edit-save-button'));

    await waitFor(() => {
      expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).toHaveBeenCalledTimes(1);
      expect(screen3.queryByTestId('detail-edit-save-button')).toBeNull();
    });
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'Best-effort edit AI comparison log upsert failed:',
      expect.anything()
    );
    expect(queryByTestId).toBeTruthy();
    warnSpy.mockRestore();
  });

  test('displays 4th Gemini row in edit modal and allows saving while Gemini is running with abortGemini called', async () => {
    const abortGemini = jest.fn();
    const predictions: MultiModelPredictionsMap = {
      ...createEmptyMultiModelPredictions('success'),
      gemini_flash_lite: createEmptyGeminiPredictionEntry('running'),
    };
    const snapshot = createMultiModelSnapshot({
      predictions,
      selection: {
        kind: 'adopted',
        modelId: 'cooking_method_9class',
        selectedMealNameRank: 1,
      },
    });
    (MealService.updateMeal as jest.Mock).mockResolvedValue(baseMeal);
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue({
      ...createAiAssistState({
        hasRun: true,
        isRunning: true,
        predictions,
        selection: {
          kind: 'adopted',
          modelId: 'cooking_method_9class',
          selectedMealNameRank: 1,
        },
        comparisonSnapshot: snapshot,
      }),
      geminiEnabled: true,
      abortGemini,
    });

    const { getByTestId, getByText } = render(<MealDetailScreen {...createProps()} />);
    fireEvent.press(getByTestId('meal-detail-edit-button'));

    expect(getByText('3モデル＋Geminiを比較・1つ選んで反映')).toBeTruthy();
    expect(getByTestId('detail-edit-ai-badge-gemini_flash_lite').props.children).toBe('Gemini');
    expect(getByTestId('detail-edit-save-button').props.accessibilityState).toEqual({
      disabled: false,
    });

    fireEvent.press(getByTestId('detail-edit-save-button'));
    await waitFor(() => {
      expect(abortGemini).toHaveBeenCalledTimes(1);
      expect(aiComparisonLogRepository.upsertEditComparisonLogBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          mealId: 'meal-1',
          snapshot,
        })
      );
    });
  });

  test('hides AI input assist in the edit modal when the meal has no photo', () => {
    const props = createProps({
      route: {
        key: 'MealDetail-test',
        name: 'MealDetail',
        params: {
          meal: {
            ...baseMeal,
            photo_path: '',
            photo_thumbnail_path: undefined,
          },
        },
      },
    });

    const { getByTestId, queryByTestId } = render(<MealDetailScreen {...props} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));

    expect(queryByTestId('detail-edit-ai-assist-section')).toBeNull();
  });

  test('shows the saved image preview and rotate action in the edit modal', () => {
    const { getByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));

    expect(getByTestId('detail-edit-image-preview').props.source).toEqual({
      uri: 'file:///full-photo.jpg',
    });
    expect(getByTestId('detail-edit-rotate-image-button')).toBeTruthy();
  });

  test('rotates the current photo and refreshes the detail image', async () => {
    (rotateMealPhotoClockwise as jest.Mock).mockResolvedValue('file:///rotated-photo.jpg');
    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...baseMeal,
      photo_path: 'file:///rotated-photo.jpg',
      photo_thumbnail_path: null,
    });

    const { getByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-rotate-image-button'));

    await waitFor(() => {
      expect(rotateMealPhotoClockwise).toHaveBeenCalledWith('file:///full-photo.jpg');
    });
    expect(MealService.updateMeal).toHaveBeenCalledWith('meal-1', {
      photo_path: 'file:///rotated-photo.jpg',
      photo_thumbnail_path: null,
    });
    expect(requestMealThumbnail).toHaveBeenCalledWith(
      'meal-1',
      'file:///rotated-photo.jpg',
      expect.objectContaining({
        onGenerated: expect.any(Function),
      })
    );

    // Old photo and thumbnail files are not deleted immediately during rotation to prevent
    // race conditions with in-flight thumbnail generation (lifecycle decoupled to #88)
    expect(deleteMealPhotoFileIfSafe).not.toHaveBeenCalled();

    // Simulate onGenerated callback
    const thumbnailCallback = (requestMealThumbnail as jest.Mock).mock.calls[0][2].onGenerated;
    act(() => {
      thumbnailCallback('meal-1', 'file:///docs/meal-1-rotated-thumb.jpg');
    });

    await waitFor(() => {
      expect(getByTestId('meal-detail-image').props.source).toEqual({
        uri: 'file:///rotated-photo.jpg',
      });
    });
  });

  test('rotates successfully when meal has no existing thumbnail', async () => {
    (rotateMealPhotoClockwise as jest.Mock).mockResolvedValue('file:///rotated-no-thumb.jpg');
    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...baseMeal,
      photo_thumbnail_path: null,
      photo_path: 'file:///rotated-no-thumb.jpg',
    });

    const mealWithoutThumb = {
      ...baseMeal,
      photo_thumbnail_path: undefined,
    };

    const { getByTestId } = render(
      <MealDetailScreen
        {...createProps({
          route: {
            key: 'MealDetail-test',
            name: 'MealDetail',
            params: {
              meal: mealWithoutThumb,
              meals: [mealWithoutThumb],
            },
          },
        })}
      />
    );

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-rotate-image-button'));

    await waitFor(() => {
      expect(rotateMealPhotoClockwise).toHaveBeenCalledWith('file:///full-photo.jpg');
    });
    expect(MealService.updateMeal).toHaveBeenCalledWith('meal-1', {
      photo_path: 'file:///rotated-no-thumb.jpg',
      photo_thumbnail_path: null,
    });
    expect(requestMealThumbnail).toHaveBeenCalledWith(
      'meal-1',
      'file:///rotated-no-thumb.jpg',
      expect.any(Object)
    );
  });

  test('disables the rotate action while rotation is running', async () => {
    const deferred = createDeferred<string>();
    (rotateMealPhotoClockwise as jest.Mock).mockReturnValue(deferred.promise);
    (MealService.updateMeal as jest.Mock).mockResolvedValue({
      ...baseMeal,
      photo_path: 'file:///rotated-photo.jpg',
      photo_thumbnail_path: null,
    });

    const { findByText, getByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-rotate-image-button'));

    expect(await findByText('回転中...')).toBeTruthy();
    expect(getByTestId('detail-edit-rotate-image-button').props.accessibilityState?.disabled).toBe(
      true
    );

    fireEvent.press(getByTestId('detail-edit-rotate-image-button'));
    expect(rotateMealPhotoClockwise).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve('file:///rotated-photo.jpg');
      await Promise.resolve();
    });
  });

  test('shows an alert and keeps the meal unchanged when rotation fails', async () => {
    (rotateMealPhotoClockwise as jest.Mock).mockRejectedValue(new Error('rotate failed'));

    const { getByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-rotate-image-button'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith('エラー', '写真の回転に失敗しました。');
    });
    expect(MealService.updateMeal).not.toHaveBeenCalled();
    expect(getByTestId('meal-detail-image').props.source).toEqual({
      uri: 'file:///full-photo.jpg',
    });
  });

  test('cleans up rotated photo file when MealService.updateMeal fails', async () => {
    (rotateMealPhotoClockwise as jest.Mock).mockResolvedValue('file:///rotated-fail.jpg');
    (MealService.updateMeal as jest.Mock).mockResolvedValue(null);

    const { getByTestId } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-edit-button'));
    fireEvent.press(getByTestId('detail-edit-rotate-image-button'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith('エラー', '写真の回転に失敗しました。');
    });
    expect(deleteMealPhotoFileIfSafe).toHaveBeenCalledWith('file:///rotated-fail.jpg');
  });

  test('opens the share composer with photo preview and shares the edited text', async () => {
    const { getByTestId, getByText } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-share-button'));

    expect(getByText('共有する前に確認')).toBeTruthy();
    expect(getByTestId('share-preview-image').props.source).toEqual({
      uri: 'file:///full-photo.jpg',
    });
    expect(getByTestId('share-text-input').props.value).toBe('');

    fireEvent.changeText(
      getByTestId('share-text-input'),
      '食事記録: 焼き魚定食\n料理ジャンル: 和食'
    );
    fireEvent.press(getByTestId('share-submit-button'));

    await waitFor(() => {
      expect(Share.share).toHaveBeenCalledWith({
        title: '焼き魚定食',
        message: '食事記録: 焼き魚定食\n料理ジャンル: 和食',
        url: 'file:///full-photo.jpg',
      });
    });
  });

  test('shows an alert when shareMealContent fails', async () => {
    const error = new Error('share failed: /data/user/0/com.app/photos/meal.jpg');
    jest.spyOn(MealShareModule, 'shareMealContent').mockRejectedValueOnce(error);

    const { getByTestId, getByText } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-share-button'));

    expect(getByText('共有する前に確認')).toBeTruthy();

    fireEvent.press(getByTestId('share-submit-button'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith('エラー', '共有シートを開けませんでした。');
    });
    expect(console.error).toHaveBeenCalledWith(
      'Failed to open share sheet:',
      expect.objectContaining({
        message: 'share failed: [MASKED_PATH]/meal.jpg',
      })
    );
  });

  test('shows an alert and logs sanitized error when meal deletion fails', async () => {
    const props = createProps();
    const error = new Error('delete failed: /Users/developer/data/db.sqlite');
    (MealService.softDeleteMeal as jest.Mock).mockRejectedValueOnce(error);

    const { getByTestId } = render(<MealDetailScreen {...props} />);

    fireEvent.press(getByTestId('meal-detail-delete-button'));

    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as {
      text: string;
      onPress?: () => void;
    }[];

    await act(async () => {
      await buttons.find(button => button.text === '削除')?.onPress?.();
    });

    expect(console.error).toHaveBeenCalledWith(
      'Failed to delete meal:',
      expect.objectContaining({
        message: 'delete failed: [MASKED_PATH]/db.sqlite',
      })
    );
    expect(Alert.alert).toHaveBeenCalledWith('エラー', '削除に失敗しました。');
  });

  test('uses MealShare native module on Android when available', async () => {
    Platform.OS = 'android';
    const mockShareMeal = jest.fn().mockResolvedValue({ success: true });
    NativeModules.MealShare = { shareMeal: mockShareMeal };

    const { getByTestId, getByText } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-share-button'));

    expect(getByText('共有する前に確認')).toBeTruthy();
    fireEvent.press(getByTestId('share-submit-button'));

    await waitFor(() => {
      expect(mockShareMeal).toHaveBeenCalledWith({
        title: '共有',
        text: '',
        photoUri: 'file:///full-photo.jpg',
        mimeType: 'image/jpeg',
      });
    });
    expect(mockShareMeal.mock.calls[0][0].text).not.toContain('焼き加減がよかった');
    expect(mockShareMeal.mock.calls[0][0].text).not.toContain('自宅');
    expect(mockShareMeal.mock.calls[0][0].text).not.toContain('場所');
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(Share.share).not.toHaveBeenCalled();
  });

  test('uses expo-sharing to attach the photo on Android when native module is unavailable', async () => {
    Platform.OS = 'android';

    const { getByTestId, getByText } = render(<MealDetailScreen {...createProps()} />);

    fireEvent.press(getByTestId('meal-detail-share-button'));

    expect(getByText('共有する前に確認')).toBeTruthy();
    expect(getByText('写真を共有します。投稿文は共有先で調整できます。')).toBeTruthy();
    fireEvent.press(getByTestId('share-submit-button'));

    await waitFor(() => {
      expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///full-photo.jpg', {
        dialogTitle: '共有',
        mimeType: 'image/jpeg',
      });
    });
    expect(Share.share).not.toHaveBeenCalled();
  });

  test('falls back to the standard Android share sheet when there is no photo', async () => {
    Platform.OS = 'android';

    const props = createProps({
      route: {
        key: 'MealDetail-test',
        name: 'MealDetail',
        params: {
          meal: {
            ...baseMeal,
            photo_path: '',
            photo_thumbnail_path: undefined,
          },
        },
      },
    });

    const { getByTestId, queryByText } = render(<MealDetailScreen {...props} />);

    fireEvent.press(getByTestId('meal-detail-share-button'));

    expect(queryByText('写真を共有します。投稿文は共有先で調整できます。')).toBeNull();
    fireEvent.press(getByTestId('share-submit-button'));

    await waitFor(() => {
      expect(Share.share).toHaveBeenCalledWith(
        {
          title: '焼き魚定食',
          message: '',
        },
        {
          dialogTitle: '共有',
        }
      );
    });
    expect((Share.share as jest.Mock).mock.calls[0][0].message).not.toContain('焼き加減がよかった');
    expect((Share.share as jest.Mock).mock.calls[0][0].message).not.toContain('自宅');
    expect((Share.share as jest.Mock).mock.calls[0][0].message).not.toContain('場所');
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  test('action buttons and share modal buttons have accessibilityRole="button" and explicit accessibilityLabel', () => {
    const props = createProps();
    const { getByTestId } = render(<MealDetailScreen {...props} />);

    const editBtn = getByTestId('meal-detail-edit-button');
    expect(editBtn.props.accessibilityRole).toBe('button');
    expect(editBtn.props.accessibilityLabel).toBe('編集');

    const shareBtn = getByTestId('meal-detail-share-button');
    expect(shareBtn.props.accessibilityRole).toBe('button');
    expect(shareBtn.props.accessibilityLabel).toBe('共有');

    const deleteBtn = getByTestId('meal-detail-delete-button');
    expect(deleteBtn.props.accessibilityRole).toBe('button');
    expect(deleteBtn.props.accessibilityLabel).toBe('削除');

    fireEvent.press(shareBtn);

    const cancelBtn = getByTestId('share-cancel-button');
    expect(cancelBtn.props.accessibilityRole).toBe('button');
    expect(cancelBtn.props.accessibilityLabel).toBe('閉じる');

    const submitBtn = getByTestId('share-submit-button');
    expect(submitBtn.props.accessibilityRole).toBe('button');
    expect(submitBtn.props.accessibilityLabel).toBe('共有を開く');
  });

  test('displays placeholder in share composer when meal has no notes', () => {
    const props = createProps({
      route: {
        key: 'MealDetail-test',
        name: 'MealDetail',
        params: {
          meal: {
            ...baseMeal,
            notes: undefined,
          },
        },
      },
    });

    const { getByTestId, getByPlaceholderText } = render(<MealDetailScreen {...props} />);

    fireEvent.press(getByTestId('meal-detail-share-button'));

    expect(getByPlaceholderText('写真のみ共有されます（テキストを追加可能）')).toBeTruthy();
    expect(getByTestId('share-text-input').props.value).toBe('');
  });
});
