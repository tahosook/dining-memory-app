import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { CameraView as CameraViewType } from 'expo-camera';
import { PermissionStatus } from 'expo-modules-core';
import {
  buildMealInputAssistUiProps,
  type MealInputAssistHookLike,
} from '../src/components/common/MealInputAssistSection';
import CameraView, { type CameraViewProps } from '../src/components/screens/camera/CameraView';
import { CaptureReview } from '../src/components/screens/camera/CaptureReview';
import {
  buildMultiModelAssistUiProps,
  MultiModelAssistSection,
  type MultiModelAssistUiProps,
  type MultiModelCaptureAssistHookLike,
} from '../src/components/screens/camera/MultiModelAssistSection';
import {
  createEmptyGeminiPredictionEntry,
  createEmptyMultiModelPredictions,
} from '../src/ai/mealInputAssist';
import type { CaptureReviewState } from '../src/hooks/cameraCapture/useCameraCapture';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0 })),
}));

jest.mock('../src/components/common/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
}));

jest.mock('expo-camera', () => {
  const ReactModule = require('react');

  return {
    CameraView: jest.fn(({ children, ...props }) =>
      ReactModule.createElement('View', { ...props, testID: 'camera-view' }, children)
    ),
  };
});

function createCaptureReview(overrides: Partial<CaptureReviewState> = {}): CaptureReviewState {
  return {
    source: 'camera',
    photoUri: 'file:///photos/meal.jpg',
    width: 1080,
    height: 1440,
    capturedAtMs: 1700000000000,
    mealName: '',
    cuisineType: '',
    locationName: '',
    notes: '',
    isHomemade: false,
    ...overrides,
  };
}

function createMultiModelAssistUiProps(
  overrides: Partial<MultiModelAssistUiProps> = {}
): MultiModelAssistUiProps {
  return {
    availability: { kind: 'enabled' },
    isRunning: false,
    predictions: createEmptyMultiModelPredictions('idle'),
    selection: { kind: 'unselected' },
    noteDraftSkippedManual: false,
    noteDraftManualAppended: false,
    onRetry: jest.fn().mockResolvedValue(undefined),
    onAdoptModel: jest.fn(),
    onSelectNone: jest.fn(),
    onSelectMealNameChip: jest.fn(),
    onSelectCuisineChip: jest.fn(),
    onAppendSkippedNoteDraft: jest.fn(),
    ...overrides,
  };
}

describe('buildMealInputAssistUiProps', () => {
  test('maps all status fields and handlers into MealInputAssistUiProps', () => {
    const requestSuggestions = jest.fn().mockResolvedValue(undefined);
    const applyNoteDraftSuggestion = jest.fn();
    const applyMealNameSuggestion = jest.fn();
    const applyCuisineSuggestion = jest.fn();

    const hookResult: MealInputAssistHookLike = {
      status: 'success',
      suggestions: {
        source: 'mediapipe',
        noteDraft: { value: 'サクサクの天ぷら定食', label: '下書き', source: 'mediapipe' },
        mealNames: [{ value: '天ぷら定食', label: '天ぷら定食', source: 'mediapipe' }],
        cuisineTypes: [{ value: '和食', label: '和食', source: 'mediapipe' }],
      },
      errorMessage: null,
      progress: {
        stage: 'finalizing',
        message: '仕上げ中',
        progress: 0.9,
        elapsedMs: 1200,
        estimatedRemainingMs: 100,
      },
      disabledReason: null,
      requestSuggestions,
      applyNoteDraftSuggestion,
      applyMealNameSuggestion,
      applyCuisineSuggestion,
    };

    const uiProps = buildMealInputAssistUiProps(hookResult);

    expect(uiProps).toEqual({
      status: 'success',
      suggestions: hookResult.suggestions,
      errorMessage: null,
      progress: hookResult.progress,
      disabledReason: null,
      onRequestSuggestions: requestSuggestions,
      onApplyNoteDraftSuggestion: applyNoteDraftSuggestion,
      onApplyMealNameSuggestion: applyMealNameSuggestion,
      onApplyCuisineSuggestion: applyCuisineSuggestion,
    });
  });

  test('preserves undefined optional meal name and cuisine apply handlers', () => {
    const hookResult: MealInputAssistHookLike = {
      status: 'disabled',
      suggestions: {
        source: 'disabled',
        noteDraft: null,
        mealNames: [],
        cuisineTypes: [],
      },
      errorMessage: null,
      progress: null,
      disabledReason: 'モデル未導入',
      requestSuggestions: jest.fn().mockResolvedValue(undefined),
      applyNoteDraftSuggestion: jest.fn(),
    };

    const uiProps = buildMealInputAssistUiProps(hookResult);

    expect(uiProps.disabledReason).toBe('モデル未導入');
    expect(uiProps.onApplyMealNameSuggestion).toBeUndefined();
    expect(uiProps.onApplyCuisineSuggestion).toBeUndefined();
  });
});

describe('buildMultiModelAssistUiProps', () => {
  test('maps all multi-model state fields and handlers into MultiModelAssistUiProps', () => {
    const hookResult: MultiModelCaptureAssistHookLike = createMultiModelAssistUiProps({
      isRunning: true,
      selection: { kind: 'adopted', modelId: 'personal_dual_dish', selectedMealNameRank: 1 },
      noteDraftSkippedManual: true,
    });

    const uiProps = buildMultiModelAssistUiProps(hookResult);

    expect(uiProps).toEqual({
      availability: hookResult.availability,
      isRunning: true,
      predictions: hookResult.predictions,
      selection: { kind: 'adopted', modelId: 'personal_dual_dish', selectedMealNameRank: 1 },
      noteDraftSkippedManual: true,
      noteDraftManualAppended: false,
      onRetry: hookResult.onRetry,
      onAdoptModel: hookResult.onAdoptModel,
      onSelectNone: hookResult.onSelectNone,
      onSelectMealNameChip: hookResult.onSelectMealNameChip,
      onSelectCuisineChip: hookResult.onSelectCuisineChip,
      onAppendSkippedNoteDraft: hookResult.onAppendSkippedNoteDraft,
    });

    const onRetryGemini = jest.fn().mockResolvedValue(undefined);
    expect(buildMultiModelAssistUiProps({ ...hookResult, onRetryGemini }).onRetryGemini).toBe(
      onRetryGemini
    );
  });
});

describe('CaptureReview', () => {
  test('expands location and notes inputs automatically when initial values are non-empty', () => {
    const { getByTestId, queryByTestId } = render(
      <CaptureReview
        captureReview={createCaptureReview({
          locationName: '駅前食堂',
          notes: '日替わりランチ',
        })}
        savingCapture={false}
        aiAssist={createMultiModelAssistUiProps()}
        onChange={jest.fn()}
        onCancel={jest.fn()}
        onSave={jest.fn().mockResolvedValue(undefined)}
      />
    );

    expect(getByTestId('location-input').props.value).toBe('駅前食堂');
    expect(getByTestId('notes-input').props.value).toBe('日替わりランチ');
    expect(queryByTestId('location-input-trigger')).toBeNull();
    expect(queryByTestId('notes-input-trigger')).toBeNull();
  });

  test('renders 3 labeled model rows, handles adopt, select-none, retry, and adopted chips', () => {
    const onRetry = jest.fn().mockResolvedValue(undefined);
    const onAdoptModel = jest.fn();
    const onSelectNone = jest.fn();
    const onSelectMealNameChip = jest.fn();
    const onSelectCuisineChip = jest.fn();

    const predictions = createEmptyMultiModelPredictions('success');
    predictions.cooking_method_9class.suggestions = {
      source: 'mediapipe-static-image',
      noteDraft: null,
      mealNames: [
        { value: '魚料理', label: '魚料理', confidence: 0.72, source: 'mediapipe-static-image' },
      ],
      cuisineTypes: [
        { value: '和食', label: '和食', confidence: 0.72, source: 'mediapipe-static-image' },
      ],
    };
    predictions.universal_dining_23class.suggestions = {
      source: 'mediapipe-static-image',
      noteDraft: null,
      mealNames: [
        {
          value: '焼き魚定食',
          label: '焼き魚定食',
          confidence: 0.61,
          source: 'mediapipe-static-image',
        },
        {
          value: '一汁三菜・おうち定食',
          label: '一汁三菜・おうち定食',
          confidence: 0.25,
          source: 'mediapipe-static-image',
        },
      ],
      cuisineTypes: [
        { value: '和食', label: '和食', confidence: 0.61, source: 'mediapipe-static-image' },
      ],
    };
    predictions.personal_dual_dish.status = 'not_installed';

    const { getByTestId, getByText } = render(
      <CaptureReview
        captureReview={createCaptureReview()}
        savingCapture={false}
        aiAssist={createMultiModelAssistUiProps({
          predictions,
          selection: {
            kind: 'adopted',
            modelId: 'universal_dining_23class',
            selectedMealNameRank: 1,
          },
          onRetry,
          onAdoptModel,
          onSelectNone,
          onSelectMealNameChip,
          onSelectCuisineChip,
        })}
        onChange={jest.fn()}
        onCancel={jest.fn()}
        onSave={jest.fn().mockResolvedValue(undefined)}
      />
    );

    expect(getByTestId('multi-model-badge-cooking_method_9class').props.children).toBe(
      '調理法 (9)'
    );
    expect(getByTestId('multi-model-badge-universal_dining_23class').props.children).toBe(
      '定番料理 (23)'
    );
    expect(getByTestId('multi-model-badge-personal_dual_dish').props.children).toBe('わたし専用');
    expect(getByText('未導入（設定画面で取得）')).toBeTruthy();
    expect(getByTestId('multi-model-adopted-label').props.children).toEqual([
      '採用中: ',
      '汎用（定番料理・23クラス）',
    ]);

    fireEvent.press(getByTestId('multi-model-row-cooking_method_9class'));
    expect(onAdoptModel).toHaveBeenCalledWith('cooking_method_9class');

    fireEvent.press(getByTestId('multi-model-meal-chip-1'));
    expect(onSelectMealNameChip).toHaveBeenCalledWith(
      expect.objectContaining({ value: '一汁三菜・おうち定食' }),
      2
    );

    fireEvent.press(getByTestId('multi-model-cuisine-chip-0'));
    expect(onSelectCuisineChip).toHaveBeenCalledWith(expect.objectContaining({ value: '和食' }));

    fireEvent.press(getByTestId('multi-model-select-none-button'));
    expect(onSelectNone).toHaveBeenCalledTimes(1);

    fireEvent.press(getByTestId('multi-model-assist-retry-button'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('renders manual-mode launcher button in light theme and reveals 3-model comparison after run', () => {
    const onRun = jest.fn().mockResolvedValue(undefined);
    const baseProps = createMultiModelAssistUiProps({
      variant: 'light',
      mode: 'manual',
      hasRun: false,
      testIDPrefix: 'detail-edit-ai',
      onRun,
    });

    const { getByTestId, getByText, queryByTestId, rerender } = render(
      <MultiModelAssistSection {...baseProps} />
    );

    expect(getByTestId('detail-edit-ai-assist-section')).toBeTruthy();
    expect(queryByTestId('detail-edit-ai-row-cooking_method_9class')).toBeNull();

    fireEvent.press(getByTestId('detail-edit-ai-assist-run-button'));
    expect(onRun).toHaveBeenCalledTimes(1);

    const predictions = createEmptyMultiModelPredictions('success');
    predictions.cooking_method_9class.suggestions = {
      source: 'mediapipe-static-image',
      noteDraft: null,
      mealNames: [
        { value: '焼き魚', label: '焼き魚', confidence: 0.8, source: 'mediapipe-static-image' },
      ],
      cuisineTypes: [
        { value: '和食', label: '和食', confidence: 0.8, source: 'mediapipe-static-image' },
      ],
    };

    rerender(
      <MultiModelAssistSection
        {...baseProps}
        hasRun
        predictions={predictions}
        selection={{
          kind: 'adopted',
          modelId: 'cooking_method_9class',
          selectedMealNameRank: 1,
        }}
      />
    );

    expect(getByText('3モデルを比較・1つ選んで反映')).toBeTruthy();
    expect(getByTestId('detail-edit-ai-row-cooking_method_9class')).toBeTruthy();
    expect(getByTestId('detail-edit-ai-badge-cooking_method_9class').props.children).toBe(
      '調理法 (9)'
    );
    expect(getByTestId('detail-edit-ai-adopted-panel')).toBeTruthy();
  });
});

describe('CameraView boundaries', () => {
  const cameraRef: React.RefObject<CameraViewType | null> = { current: null };
  const grantedPermission = {
    granted: true,
    canAskAgain: true,
    expires: 'never' as const,
    status: PermissionStatus.GRANTED,
  };

  function createBaseProps(overrides: Partial<CameraViewProps> = {}): CameraViewProps {
    return {
      takingPhoto: false,
      pickingPhotoFromLibrary: false,
      facing: 'back',
      cameraRef,
      cameraPermission: grantedPermission,
      permissionUiState: 'granted',
      captureReview: null,
      savingCapture: false,
      aiAssist: createMultiModelAssistUiProps(),
      onTakePicture: jest.fn().mockResolvedValue(undefined),
      onAddPhotoFromLibrary: jest.fn().mockResolvedValue(undefined),
      onFlipCamera: jest.fn(),
      onClose: jest.fn(),
      onRequestPermission: jest.fn().mockResolvedValue(undefined),
      onOpenSettings: jest.fn().mockResolvedValue(undefined),
      onCaptureReviewChange: jest.fn(),
      onCaptureReviewCancel: jest.fn(),
      onCaptureReviewSave: jest.fn().mockResolvedValue(undefined),
      ...overrides,
    };
  }

  test('disables close button while savingCapture is true and keeps ExpoCameraView mounted', () => {
    const onClose = jest.fn();
    const { getByTestId, queryByTestId } = render(
      <CameraView
        {...createBaseProps({
          captureReview: createCaptureReview(),
          savingCapture: true,
          onClose,
        })}
      />
    );

    const closeButton = getByTestId('close-button');
    expect(closeButton.props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(closeButton);
    expect(onClose).not.toHaveBeenCalled();

    expect(getByTestId('camera-view')).toBeTruthy();
    expect(queryByTestId('add-photo-from-library-button')).toBeNull();
  });

  test('renders bottom library action and triggers handler when granted without review', () => {
    const onAddPhotoFromLibrary = jest.fn().mockResolvedValue(undefined);
    const { getByTestId } = render(
      <CameraView
        {...createBaseProps({
          onAddPhotoFromLibrary,
        })}
      />
    );

    fireEvent.press(getByTestId('add-photo-from-library-button'));
    expect(onAddPhotoFromLibrary).toHaveBeenCalledTimes(1);
  });

  test('renders permission request and denied views via PermissionViews', () => {
    const onRequestPermission = jest.fn().mockResolvedValue(undefined);
    const onOpenSettings = jest.fn().mockResolvedValue(undefined);

    const requestView = render(
      <CameraView
        {...createBaseProps({
          permissionUiState: 'needs_request',
          onRequestPermission,
        })}
      />
    );
    fireEvent.press(requestView.getByTestId('request-camera-permission-button'));
    expect(onRequestPermission).toHaveBeenCalledTimes(1);

    const deniedView = render(
      <CameraView
        {...createBaseProps({
          permissionUiState: 'denied',
          onOpenSettings,
        })}
      />
    );
    fireEvent.press(deniedView.getByTestId('open-camera-settings-button'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  test('renders optional 4th Gemini row with offline skip message and noteDraft support when Gemini prediction is present', () => {
    const onAdoptModel = jest.fn();
    const predictions = {
      ...createEmptyMultiModelPredictions('success'),
      gemini_flash_lite: {
        ...createEmptyGeminiPredictionEntry('error'),
        errorCode: 'E_GEMINI_OFFLINE',
      },
    };

    const offlineView = render(
      <CaptureReview
        captureReview={createCaptureReview()}
        savingCapture={false}
        aiAssist={createMultiModelAssistUiProps({
          geminiEnabled: true,
          predictions,
          onAdoptModel,
        })}
        onChange={jest.fn()}
        onCancel={jest.fn()}
        onSave={jest.fn().mockResolvedValue(undefined)}
      />
    );

    expect(offlineView.getByText('3モデル＋Gemini並行解析・1つ選んで反映')).toBeTruthy();
    expect(offlineView.getByTestId('multi-model-badge-gemini_flash_lite').props.children).toBe(
      'Gemini'
    );
    expect(offlineView.getByTestId('multi-model-summary-gemini_flash_lite').props.children).toBe(
      'オフラインのためスキップ'
    );

    const httpErrorView = render(
      <CaptureReview
        captureReview={createCaptureReview()}
        savingCapture={false}
        aiAssist={createMultiModelAssistUiProps({
          geminiEnabled: true,
          predictions: {
            ...createEmptyMultiModelPredictions('success'),
            gemini_flash_lite: {
              ...createEmptyGeminiPredictionEntry('error'),
              errorCode: 'E_GEMINI_HTTP',
              errorMessage:
                'HTTP 400: INVALID_ARGUMENT: Invalid payload (AIzaSySecretUiShouldMask12345)',
            },
          },
          onAdoptModel,
        })}
        onChange={jest.fn()}
        onCancel={jest.fn()}
        onSave={jest.fn().mockResolvedValue(undefined)}
      />
    );
    const httpSummary = httpErrorView.getByTestId('multi-model-summary-gemini_flash_lite').props
      .children as string;
    expect(httpSummary).toContain('HTTP 400');
    expect(httpSummary).toContain('INVALID_ARGUMENT');
    expect(httpSummary).not.toContain('AIzaSySecretUiShouldMask12345');

    const successPredictions = {
      ...createEmptyMultiModelPredictions('success'),
      personal_dual_dish: {
        ...createEmptyMultiModelPredictions('success').personal_dual_dish,
        suggestions: {
          source: 'mediapipe-static-image' as const,
          mealNames: [
            {
              value: '鶏の照り焼き',
              label: '鶏の照り焼き',
              confidence: 0.8,
              source: 'mediapipe-static-image' as const,
            },
          ],
          cuisineTypes: [
            {
              value: '和食' as const,
              label: '和食',
              confidence: 0.8,
              source: 'mediapipe-static-image' as const,
            },
          ],
          noteDraft: {
            value: '主菜: 鶏の照り焼き / 副菜: ほうれん草',
            label: '主菜: 鶏の照り焼き / 副菜: ほうれん草',
            confidence: 0.8,
            source: 'mediapipe-static-image' as const,
          },
        },
      },
      gemini_flash_lite: {
        ...createEmptyGeminiPredictionEntry('success'),
        suggestions: {
          source: 'gemini-flash-lite',
          mealNames: [
            {
              value: 'カツカレー',
              label: 'カツカレー',
              confidence: 0.92,
              source: 'gemini-flash-lite',
            },
          ],
          cuisineTypes: [
            {
              value: '洋食' as const,
              label: '洋食',
              confidence: 0.92,
              source: 'gemini-flash-lite',
            },
          ],
          noteDraft: {
            value: 'とんかつが乗ったカレーライス',
            label: 'とんかつが乗ったカレーライス',
            confidence: 0.92,
            source: 'gemini-flash-lite',
          },
        },
      },
    };

    const successView = render(
      <MultiModelAssistSection
        {...createMultiModelAssistUiProps({
          geminiEnabled: true,
          variant: 'light',
          mode: 'manual',
          hasRun: true,
          testIDPrefix: 'detail-edit-ai',
          predictions: successPredictions,
          selection: {
            kind: 'adopted',
            modelId: 'gemini_flash_lite',
            selectedMealNameRank: 1,
          },
          onAdoptModel,
        })}
      />
    );

    expect(successView.getByText('3モデル＋Geminiを比較・1つ選んで反映')).toBeTruthy();
    expect(
      successView.getByTestId('detail-edit-ai-summary-personal_dual_dish').props.children
    ).toBe('鶏の照り焼き ・ 和食');
    expect(
      successView.getByTestId('detail-edit-ai-summary-personal_dual_dish').props.children
    ).not.toContain('[メモあり]');
    expect(successView.getByTestId('detail-edit-ai-summary-gemini_flash_lite').props.children).toBe(
      'カツカレー ・ 洋食'
    );
    expect(
      successView.getByTestId('detail-edit-ai-summary-gemini_flash_lite').props.children
    ).not.toContain('[メモあり]');
    expect(successView.getByTestId('detail-edit-ai-gemini-model-name').props.children).toBe(
      'Flash-Lite 最新'
    );
    expect(successView.getByTestId('detail-edit-ai-adopted-label').props.children).toEqual([
      '採用中: ',
      'Gemini（Flash-Lite 最新・クラウド）',
    ]);
    expect(successView.getByTestId('detail-edit-ai-notedraft-autofilled-hint')).toBeTruthy();
    fireEvent.press(successView.getByTestId('detail-edit-ai-row-gemini_flash_lite'));
    expect(onAdoptModel).toHaveBeenCalledWith('gemini_flash_lite');

    // Display name adapts to the selected preset or custom Gemini/Gemma model ID
    const gemmaView = render(
      <MultiModelAssistSection
        {...createMultiModelAssistUiProps({
          geminiEnabled: true,
          geminiModelId: 'gemma-4-31b-it',
          predictions: {
            ...successPredictions,
            gemini_flash_lite: {
              ...successPredictions.gemini_flash_lite,
              modelVersion: 'gemma-4-31b-it',
            },
          },
          selection: {
            kind: 'adopted',
            modelId: 'gemini_flash_lite',
            selectedMealNameRank: 1,
          },
          onAdoptModel,
        })}
      />
    );
    expect(gemmaView.getByTestId('multi-model-gemini-model-name').props.children).toBe(
      'Gemma 4 31B'
    );
    expect(gemmaView.getByTestId('multi-model-adopted-label').props.children).toEqual([
      '採用中: ',
      'Gemma（4 31B・クラウド）',
    ]);

    // Single-classification candidates also surface noteDraft autofill hint and skip-append UI without restoring [メモあり]
    const cookingDraftPredictions = {
      ...successPredictions,
      cooking_method_9class: {
        modelId: 'cooking_method_9class' as const,
        modelVersion: 'cm-v1',
        status: 'success' as const,
        latencyMs: 25,
        errorCode: null,
        errorMessage: null,
        topRawLabels: [{ label: 'fish_dish', score: 0.9 }],
        derivedScene: null,
        suggestions: {
          source: 'mediapipe-static-image' as const,
          mealNames: [
            {
              value: '魚料理',
              label: '魚料理',
              confidence: 0.9,
              source: 'mediapipe-static-image' as const,
            },
          ],
          cuisineTypes: [
            {
              value: '和食' as const,
              label: '和食',
              confidence: 0.9,
              source: 'mediapipe-static-image' as const,
            },
          ],
          noteDraft: {
            value: '魚料理を中心とした和食の一品です。',
            label: '魚料理を中心とした和食の一品です。',
            confidence: 0.9,
            source: 'mediapipe-static-image' as const,
          },
        },
      },
    };
    const cookingDraftView = render(
      <MultiModelAssistSection
        {...createMultiModelAssistUiProps({
          predictions: cookingDraftPredictions,
          selection: {
            kind: 'adopted',
            modelId: 'cooking_method_9class',
            selectedMealNameRank: 1,
          },
          noteDraftSkippedManual: true,
        })}
      />
    );
    expect(
      cookingDraftView.getByTestId('multi-model-summary-cooking_method_9class').props.children
    ).toBe('魚料理 ・ 和食');
    expect(
      cookingDraftView.getByTestId('multi-model-summary-cooking_method_9class').props.children
    ).not.toContain('[メモあり]');
    expect(cookingDraftView.getByTestId('multi-model-notedraft-append-button')).toBeTruthy();
  });

  test('displays elapsed seconds while Gemini is running and exposes Gemini-only retry button on error', () => {
    jest.useFakeTimers();
    try {
      const onRetryGemini = jest.fn().mockResolvedValue(undefined);
      const runningPredictions = {
        ...createEmptyMultiModelPredictions('success'),
        gemini_flash_lite: createEmptyGeminiPredictionEntry('running', 'gemini-4-hydrogen'),
      };

      const view = render(
        <MultiModelAssistSection
          {...createMultiModelAssistUiProps({
            geminiEnabled: true,
            geminiModelId: 'gemini-4-hydrogen',
            isRunning: true,
            predictions: runningPredictions,
            onRetryGemini,
          })}
        />
      );

      expect(view.getByTestId('multi-model-summary-gemini_flash_lite').props.children).toBe(
        '解析中... (0秒)'
      );
      expect(view.queryByTestId('multi-model-gemini-retry-button')).toBeNull();

      act(() => {
        jest.advanceTimersByTime(5000);
      });

      expect(view.getByTestId('multi-model-summary-gemini_flash_lite').props.children).toBe(
        '解析中... (5秒)'
      );

      const errorPredictions = {
        ...createEmptyMultiModelPredictions('success'),
        cooking_method_9class: {
          ...createEmptyMultiModelPredictions('error').cooking_method_9class,
          errorCode: 'E_RUN_FAILED',
          errorMessage: 'local failed',
        },
        gemini_flash_lite: {
          ...createEmptyGeminiPredictionEntry('error', 'gemini-4-hydrogen'),
          errorCode: 'E_GEMINI_TIMEOUT',
          errorMessage: '応答がタイムアウトしました。',
        },
      };

      view.rerender(
        <MultiModelAssistSection
          {...createMultiModelAssistUiProps({
            geminiEnabled: true,
            geminiModelId: 'gemini-4-hydrogen',
            isRunning: false,
            predictions: errorPredictions,
            onRetryGemini,
          })}
        />
      );

      expect(view.getByTestId('multi-model-summary-gemini_flash_lite').props.children).toBe(
        'タイムアウトのためスキップ'
      );
      fireEvent.press(view.getByTestId('multi-model-gemini-retry-button'));
      expect(onRetryGemini).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
