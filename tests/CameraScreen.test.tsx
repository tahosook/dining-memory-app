import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { ActivityIndicator, Alert } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import * as Camera from 'expo-camera';
import {
  useCameraPermission,
  useCameraCapture,
  useMultiModelCaptureAssist,
  type MultiModelComparisonSnapshot,
} from '../src/hooks/cameraCapture';
import { createEmptyMultiModelPredictions } from '../src/ai/mealInputAssist/multiModelMealAssistRunner';
import CameraScreen from '../src/screens/CameraScreen/CameraScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0 })),
}));

jest.mock('../src/components/common/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
}));

jest.mock('../src/hooks/cameraCapture', () => ({
  useCameraPermission: jest.fn(),
  useCameraCapture: jest.fn(),
  useMultiModelCaptureAssist: jest.fn(),
}));

jest.mock('expo-camera', () => {
  const ReactModule = require('react');

  return {
    CameraView: jest.fn(({ children, ...props }) =>
      ReactModule.createElement('View', { ...props, testID: 'camera-view' }, children)
    ),
    useCameraPermissions: jest.fn(),
  };
});

const mockCameraRef: { current: unknown } = {
  current: null,
};

jest.mock('expo-media-library', () => ({
  createAssetAsync: jest.fn(),
  getPermissionsAsync: jest.fn(),
}));

jest.mock('expo-file-system', () => ({
  documentDirectory: '/mock/documents/',
  cacheDirectory: '/mock/cache/',
  deleteAsync: jest.fn(),
  writeAsStringAsync: jest.fn(),
  EncodingType: {
    Base64: 'base64',
  },
}));

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: '/mock/documents/',
  deleteAsync: jest.fn(),
  writeAsStringAsync: jest.fn(),
  EncodingType: {
    Base64: 'base64',
  },
}));

jest.mock('react-native', () => ({
  Alert: {
    alert: jest.fn(),
  },
  Platform: {
    OS: 'ios',
    select: jest.fn(),
  },
  Dimensions: {
    get: jest.fn(() => ({
      width: 375,
      height: 812,
    })),
  },
  StyleSheet: {
    create: jest.fn(styles => styles),
    flatten: jest.fn(styles => styles),
  },
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  Image: 'Image',
  TextInput: 'TextInput',
  Switch: 'Switch',
  ScrollView: 'ScrollView',
  ActivityIndicator: 'ActivityIndicator',
  InteractionManager: {
    runAfterInteractions: jest.fn((callback: () => void) => {
      callback();
      return { cancel: jest.fn() };
    }),
  },
  DevMenu: {
    show: jest.fn(),
    hide: jest.fn(),
  },
  NativeModules: {
    DevMenu: {
      show: jest.fn(),
      hide: jest.fn(),
    },
  },
  TurboModuleRegistry: {
    getEnforcing: jest.fn((name: string) => {
      if (name === 'DevMenu') {
        return {
          show: jest.fn(),
          hide: jest.fn(),
        };
      }

      return {};
    }),
  },
}));

jest.mock(
  'canvas',
  () => ({
    createCanvas: jest.fn(() => ({
      width: 800,
      height: 600,
      toDataURL: jest.fn(() => 'data:image/jpeg;base64,mockBase64Data'),
    })),
  }),
  { virtual: true }
);

const mockCameraPermissionsGranted = {
  granted: true,
  status: 'granted',
  canAskAgain: true,
  expires: 'never',
};

const mockMediaLibraryPermissionsGranted = {
  granted: true,
  status: 'granted',
  canAskAgain: true,
  accessPrivileges: 'all',
  expires: 'never',
};

const mockCameraPermissionsDenied = {
  granted: false,
  status: 'denied',
  canAskAgain: false,
  expires: 'never',
};

const mockCameraPermissionsUndetermined = {
  granted: false,
  status: 'undetermined',
  canAskAgain: true,
  expires: 'never',
};

type MockPermissionState = {
  permission:
    | typeof mockCameraPermissionsGranted
    | typeof mockCameraPermissionsDenied
    | typeof mockCameraPermissionsUndetermined
    | null;
  uiState: 'checking' | 'needs_request' | 'denied' | 'granted';
  requestPermissions: jest.Mock;
  openAppSettings: jest.Mock;
};

type MockCaptureReview = {
  source: 'camera' | 'library';
  photoUri: string;
  width: number;
  height: number;
  capturedAtMs: number;
  mealName: string;
  cuisineType: string;
  notes: string;
  locationName: string;
  isHomemade: boolean;
};

type MockCaptureState = {
  takingPhoto: boolean;
  pickingPhotoFromLibrary: boolean;
  savingCapture: boolean;
  facing: 'front' | 'back';
  cameraRef: typeof mockCameraRef;
  captureReview: MockCaptureReview | null;
  takePicture: jest.Mock;
  addPhotoFromLibrary: jest.Mock;
  flipCamera: jest.Mock;
  closeCamera: jest.Mock;
  onCaptureReviewChange: jest.Mock;
  onCaptureReviewCancel: jest.Mock;
  onCaptureReviewSave: jest.Mock;
};

type MockMultiModelAssistState = {
  availability:
    | { kind: 'enabled' }
    | {
        kind: 'disabled';
        reasonCode: 'missing_photo' | 'setting_disabled' | 'runtime_unavailable';
        reason: string;
      };
  isRunning: boolean;
  predictions: ReturnType<typeof createEmptyMultiModelPredictions>;
  selection:
    | { kind: 'unselected' }
    | {
        kind: 'adopted';
        modelId: 'cooking_method_9class' | 'universal_dining_23class' | 'personal_dual_dish';
        selectedMealNameRank: number | null;
      }
    | { kind: 'explicit_none' };
  prewarmStatus: 'idle' | 'running' | 'success' | 'error';
  appliedMetadata: {
    aiSource: string;
    aiConfidence?: number;
    appliedFields: string[];
  } | null;
  noteDraftSkippedManual: boolean;
  noteDraftManualAppended: boolean;
  comparisonSnapshot: MultiModelComparisonSnapshot | null;
  prewarm: jest.Mock;
  retry: jest.Mock;
  adoptModel: jest.Mock;
  selectNone: jest.Mock;
  selectMealNameChip: jest.Mock;
  selectCuisineChip: jest.Mock;
  appendSkippedNoteDraft: jest.Mock;
};

function createPermissionState(overrides: Partial<MockPermissionState> = {}) {
  return {
    permission: mockCameraPermissionsGranted,
    uiState: 'granted' as const,
    requestPermissions: jest.fn(),
    openAppSettings: jest.fn(),
    ...overrides,
  };
}

function createCaptureReview(overrides: Partial<MockCaptureReview> = {}): MockCaptureReview {
  return {
    photoUri: '/mock/photo.jpg',
    source: 'camera',
    width: 800,
    height: 600,
    capturedAtMs: new Date(2026, 3, 22, 21, 35, 7).getTime(),
    mealName: '',
    cuisineType: '',
    notes: '',
    locationName: '',
    isHomemade: true,
    ...overrides,
  };
}

function createCaptureState(overrides: Partial<MockCaptureState> = {}): MockCaptureState {
  return {
    takingPhoto: false,
    pickingPhotoFromLibrary: false,
    savingCapture: false,
    facing: 'back',
    cameraRef: mockCameraRef,
    captureReview: null,
    takePicture: jest.fn(),
    addPhotoFromLibrary: jest.fn(),
    flipCamera: jest.fn(),
    closeCamera: jest.fn(),
    onCaptureReviewChange: jest.fn(),
    onCaptureReviewCancel: jest.fn(),
    onCaptureReviewSave: jest.fn(),
    ...overrides,
  };
}

function createMultiModelAssistState(
  overrides: Partial<MockMultiModelAssistState> = {}
): MockMultiModelAssistState {
  return {
    availability: { kind: 'enabled' },
    isRunning: false,
    predictions: createEmptyMultiModelPredictions('idle'),
    selection: { kind: 'unselected' },
    prewarmStatus: 'idle',
    appliedMetadata: null,
    noteDraftSkippedManual: false,
    noteDraftManualAppended: false,
    comparisonSnapshot: null,
    prewarm: jest.fn(),
    retry: jest.fn().mockResolvedValue(undefined),
    adoptModel: jest.fn(),
    selectNone: jest.fn(),
    selectMealNameChip: jest.fn(),
    selectCuisineChip: jest.fn(),
    appendSkippedNoteDraft: jest.fn(),
    ...overrides,
  };
}

describe('CameraScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigate.mockClear();
    mockCameraRef.current = null;
    (useCameraCapture as jest.Mock).mockReturnValue(createCaptureState());
    (useCameraPermission as jest.Mock).mockReturnValue(createPermissionState());
    (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(createMultiModelAssistState());
  });

  describe('Permission Flow', () => {
    test('renders permission screen initially', () => {
      (useCameraPermission as jest.Mock).mockReturnValue(
        createPermissionState({
          permission: null,
          uiState: 'checking',
        })
      );

      const { getByText } = render(<CameraScreen />);

      expect(getByText('カメラ権限を確認中...')).toBeTruthy();
    });

    test('renders permission request view before requesting access', async () => {
      const requestPermissions = jest.fn().mockResolvedValue(undefined);
      (useCameraPermission as jest.Mock).mockReturnValue(
        createPermissionState({
          permission: mockCameraPermissionsUndetermined,
          uiState: 'needs_request',
          requestPermissions,
        })
      );

      const { findByText, findByTestId } = render(<CameraScreen />);

      expect(await findByText('撮影を始めるにはカメラ権限が必要です')).toBeTruthy();
      fireEvent.press(await findByTestId('request-camera-permission-button'));
      expect(requestPermissions).toHaveBeenCalled();
    });

    test('renders recovery view when permission is denied', async () => {
      const openAppSettings = jest.fn().mockResolvedValue(undefined);
      (useCameraPermission as jest.Mock).mockReturnValue(
        createPermissionState({
          permission: mockCameraPermissionsDenied,
          uiState: 'denied',
          openAppSettings,
        })
      );

      const { findByText, findByTestId } = render(<CameraScreen />);

      expect(await findByText('カメラ権限がオフになっています')).toBeTruthy();
      fireEvent.press(await findByTestId('open-camera-settings-button'));
      expect(openAppSettings).toHaveBeenCalled();
    });

    test('hides permission guidance after access is granted', async () => {
      (Camera.useCameraPermissions as jest.Mock).mockReturnValue([
        mockCameraPermissionsGranted,
        jest.fn().mockResolvedValue(mockCameraPermissionsGranted),
      ]);

      const { queryByText } = render(<CameraScreen />);

      await waitFor(() => {
        expect(queryByText('カメラ権限を確認中...')).toBeNull();
        expect(queryByText('撮影を始めるにはカメラ権限が必要です')).toBeNull();
        expect(queryByText('カメラ権限がオフになっています')).toBeNull();
      });
    });
  });

  describe('Camera Interface', () => {
    beforeEach(() => {
      (Camera.useCameraPermissions as jest.Mock).mockReturnValue([
        mockCameraPermissionsGranted,
        jest.fn().mockResolvedValue(mockCameraPermissionsGranted),
      ]);
      (MediaLibrary.getPermissionsAsync as jest.Mock).mockResolvedValue(
        mockMediaLibraryPermissionsGranted
      );
    });

    test('renders the default camera controls without capture guide copy', async () => {
      const { findByText, findByTestId, queryByText } = render(<CameraScreen />);

      expect(await findByTestId('close-button')).toBeTruthy();
      expect(await findByTestId('capture-button')).toBeTruthy();
      expect(queryByText('撮影範囲に料理を合わせてください')).toBeNull();
      expect(queryByText('ボタンをタップして撮影')).toBeNull();
      expect(await findByText('写真から追加')).toBeTruthy();
    });

    test('calls library picker action when add button is pressed', async () => {
      const addPhotoFromLibrary = jest.fn().mockResolvedValue(undefined);
      (useCameraCapture as jest.Mock).mockReturnValue(createCaptureState({ addPhotoFromLibrary }));
      const { findByTestId } = render(<CameraScreen />);

      fireEvent.press(await findByTestId('add-photo-from-library-button'));

      expect(addPhotoFromLibrary).toHaveBeenCalledTimes(1);
    });

    test('disables the library picker action while a photo is being selected', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          pickingPhotoFromLibrary: true,
        })
      );
      const { findByTestId, findByText } = render(<CameraScreen />);

      const addButton = await findByTestId('add-photo-from-library-button');

      expect(await findByText('選択中...')).toBeTruthy();
      expect(addButton.props.disabled).toBe(true);
      expect(addButton.props.accessibilityState).toEqual({ disabled: true });
    });

    test('handles close button press without crashing', async () => {
      const { findByTestId } = render(<CameraScreen />);

      fireEvent.press(await findByTestId('close-button'));
    });

    test('prewarms AI input assist after the camera is ready and idle', async () => {
      jest.useFakeTimers();
      const prewarm = jest.fn().mockResolvedValue(undefined);
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          prewarm,
        })
      );

      render(<CameraScreen />);

      act(() => {
        jest.advanceTimersByTime(1500);
      });

      expect(prewarm).toHaveBeenCalledTimes(1);
      jest.useRealTimers();
    });

    test('prewarms AI input assist using requestIdleCallback and cancels it on unmount', async () => {
      jest.useFakeTimers();
      const mockRequestIdleCallback = jest.fn((cb: () => void) => {
        cb();
        return 42;
      });
      const mockCancelIdleCallback = jest.fn();
      const originalRequestIdleCallback = (global as unknown as { requestIdleCallback?: unknown })
        .requestIdleCallback;
      const originalCancelIdleCallback = (global as unknown as { cancelIdleCallback?: unknown })
        .cancelIdleCallback;

      (global as unknown as { requestIdleCallback: unknown }).requestIdleCallback =
        mockRequestIdleCallback;
      (global as unknown as { cancelIdleCallback: unknown }).cancelIdleCallback =
        mockCancelIdleCallback;

      const prewarm = jest.fn().mockResolvedValue(undefined);
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          prewarm,
        })
      );

      const { unmount } = render(<CameraScreen />);
      expect(mockRequestIdleCallback).toHaveBeenCalledTimes(1);

      unmount();
      expect(mockCancelIdleCallback).toHaveBeenCalledWith(42);

      act(() => {
        jest.advanceTimersByTime(1500);
      });
      expect(prewarm).not.toHaveBeenCalled();

      // restore globals
      if (originalRequestIdleCallback !== undefined) {
        (global as unknown as { requestIdleCallback: unknown }).requestIdleCallback =
          originalRequestIdleCallback;
      } else {
        delete (global as unknown as { requestIdleCallback?: unknown }).requestIdleCallback;
      }
      if (originalCancelIdleCallback !== undefined) {
        (global as unknown as { cancelIdleCallback: unknown }).cancelIdleCallback =
          originalCancelIdleCallback;
      } else {
        delete (global as unknown as { cancelIdleCallback?: unknown }).cancelIdleCallback;
      }
      jest.useRealTimers();
    });
  });

  describe('Navigation', () => {
    beforeEach(() => {
      (Camera.useCameraPermissions as jest.Mock).mockReturnValue([
        mockCameraPermissionsGranted,
        jest.fn().mockResolvedValue(mockCameraPermissionsGranted),
      ]);
      (MediaLibrary.getPermissionsAsync as jest.Mock).mockResolvedValue(
        mockMediaLibraryPermissionsGranted
      );
      const closeCamera = jest.fn(() => {
        mockNavigate('Records');
      });
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          closeCamera,
        })
      );
    });

    test('navigates to Records immediately when the close button is pressed', async () => {
      const { findByTestId } = render(<CameraScreen />);

      fireEvent.press(await findByTestId('close-button'));

      expect(mockNavigate).toHaveBeenCalledWith('Records');
      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });

  describe('Capture Review', () => {
    beforeEach(() => {
      (Camera.useCameraPermissions as jest.Mock).mockReturnValue([
        mockCameraPermissionsGranted,
        jest.fn().mockResolvedValue(mockCameraPermissionsGranted),
      ]);
      (MediaLibrary.getPermissionsAsync as jest.Mock).mockResolvedValue(
        mockMediaLibraryPermissionsGranted
      );
    });

    test('renders the simplified review form higher on the screen', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
        })
      );

      const { findByText, findByTestId, queryByTestId, queryByText } = render(<CameraScreen />);
      const reviewContainer = await findByTestId('capture-review-container');
      const mealNameInput = await findByTestId('meal-name-input');

      expect(await findByText('撮影内容を確認')).toBeTruthy();
      expect(reviewContainer.props.style.paddingTop).toBe(12);
      expect(await findByTestId('multi-model-assist-section')).toBeTruthy();
      expect(await findByTestId('multi-model-badge-cooking_method_9class')).toBeTruthy();
      expect(await findByTestId('multi-model-badge-universal_dining_23class')).toBeTruthy();
      expect(await findByTestId('multi-model-badge-personal_dual_dish')).toBeTruthy();
      expect(await findByTestId('multi-model-select-none-button')).toBeTruthy();
      expect(mealNameInput.props.placeholder).toBe(
        '料理名（入力しない場合は自動で名前が付きます）'
      );
      expect(await findByTestId('capture-review-cuisine-和食')).toBeTruthy();
      expect(await findByText('自炊')).toBeTruthy();
      expect(await findByTestId('location-input-trigger')).toBeTruthy();
      expect(await findByTestId('notes-input-trigger')).toBeTruthy();
      expect(await findByTestId('save-meal-button')).toBeTruthy();
      expect(queryByText('料理ジャンル')).toBeNull();
      expect(
        queryByText('料理名やメニュー名を入れておくと、あとで探しやすくなります。')
      ).toBeNull();
      expect(queryByText('店名・施設名・自宅など、食べた場所を記録できます。')).toBeNull();
      expect(queryByText('ボタンをタップして撮影')).toBeNull();
      expect(queryByTestId('camera-view')).toBeTruthy();
    });

    test('calls cuisine type change handler when a cuisine option is pressed', async () => {
      const onCaptureReviewChange = jest.fn();
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
          onCaptureReviewChange,
        })
      );

      const { findByTestId } = render(<CameraScreen />);

      fireEvent.press(await findByTestId('capture-review-cuisine-和食'));

      expect(onCaptureReviewChange).toHaveBeenCalledWith('cuisineType', '和食');
    });

    test('reveals location and notes inputs with a single tap', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
        })
      );

      const { findByTestId, queryByTestId } = render(<CameraScreen />);

      expect(queryByTestId('location-input')).toBeNull();
      expect(queryByTestId('notes-input')).toBeNull();

      fireEvent.press(await findByTestId('location-input-trigger'));
      fireEvent.press(await findByTestId('notes-input-trigger'));

      expect((await findByTestId('location-input')).props.placeholder).toBe('場所');
      expect((await findByTestId('notes-input')).props.placeholder).toBe('メモ');
    });

    test('provides accessibility attributes for form inputs and switch with isHomemade=false', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview({ isHomemade: false }),
        })
      );

      const { findByTestId } = render(<CameraScreen />);

      const mealNameInput = await findByTestId('meal-name-input');
      expect(mealNameInput.props.accessibilityLabel).toBe('料理名');

      fireEvent.press(await findByTestId('location-input-trigger'));
      fireEvent.press(await findByTestId('notes-input-trigger'));

      const locationInput = await findByTestId('location-input');
      expect(locationInput.props.accessibilityLabel).toBe('場所');

      const notesInput = await findByTestId('notes-input');
      expect(notesInput.props.accessibilityLabel).toBe('メモ');

      const homemadeSwitch = await findByTestId('homemade-switch');
      expect(homemadeSwitch.props.accessibilityRole).toBe('switch');
      expect(homemadeSwitch.props.accessibilityLabel).toBe('自炊');
      expect(homemadeSwitch.props.accessibilityState).toEqual({ checked: false });
    });

    test('sets accessibilityState.checked to true on homemade switch when isHomemade is true', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview({ isHomemade: true }),
        })
      );

      const { findByTestId } = render(<CameraScreen />);

      const homemadeSwitch = await findByTestId('homemade-switch');
      expect(homemadeSwitch.props.accessibilityRole).toBe('switch');
      expect(homemadeSwitch.props.accessibilityLabel).toBe('自炊');
      expect(homemadeSwitch.props.accessibilityState).toEqual({ checked: true });
    });

    test('triggers retry when the retry button is pressed', async () => {
      const retry = jest.fn().mockResolvedValue(undefined);
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
        })
      );
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          retry,
        })
      );

      const { findByTestId } = render(<CameraScreen />);

      fireEvent.press(await findByTestId('multi-model-assist-retry-button'));

      expect(retry).toHaveBeenCalledTimes(1);
    });

    test('renders 3-model results with constant model badges and triggers adopt and select-none', async () => {
      const adoptModel = jest.fn();
      const selectNone = jest.fn();
      const predictions = createEmptyMultiModelPredictions('success');
      predictions.personal_dual_dish.suggestions = {
        source: 'mediapipe-static-image',
        noteDraft: {
          value: 'お味噌汁がついた海鮮丼。サクッと平日飯スタイルのごはんです。',
          label: 'お味噌汁がついた海鮮丼。サクッと平日飯スタイルのごはんです。',
          confidence: 0.91,
          source: 'mediapipe-static-image',
        },
        mealNames: [
          { value: '海鮮丼', label: '海鮮丼', confidence: 0.91, source: 'mediapipe-static-image' },
        ],
        cuisineTypes: [
          { value: '和食', label: '和食', confidence: 0.8, source: 'mediapipe-static-image' },
        ],
      };
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
        })
      );
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          predictions,
          selection: { kind: 'adopted', modelId: 'personal_dual_dish', selectedMealNameRank: 1 },
          adoptModel,
          selectNone,
        })
      );

      const { findByTestId, findByText } = render(<CameraScreen />);

      expect(await findByTestId('multi-model-adopted-panel')).toBeTruthy();
      expect(await findByText('メモ欄に下書きを自動入力しました')).toBeTruthy();

      fireEvent.press(await findByTestId('multi-model-row-personal_dual_dish'));
      expect(adoptModel).toHaveBeenCalledWith('personal_dual_dish');

      fireEvent.press(await findByTestId('multi-model-select-none-button'));
      expect(selectNone).toHaveBeenCalledTimes(1);
    });

    test('keeps the save button available when models fail or are running', async () => {
      const onCaptureReviewSave = jest.fn().mockResolvedValue(undefined);
      const predictions = createEmptyMultiModelPredictions('running');
      predictions.cooking_method_9class.status = 'error';
      predictions.cooking_method_9class.errorMessage = '解析失敗';
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
          onCaptureReviewSave,
        })
      );
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          isRunning: true,
          predictions,
        })
      );

      const { findByTestId, findAllByText } = render(<CameraScreen />);

      expect(await findAllByText('解析中...')).toHaveLength(2);
      const saveButton = await findByTestId('save-meal-button');
      expect(saveButton.props.disabled).toBeFalsy();

      fireEvent.press(saveButton);
      expect(onCaptureReviewSave).toHaveBeenCalledTimes(1);
    });

    test('disables the save button and shows spinner while capture review is saving', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
          savingCapture: true,
        })
      );

      const { findByTestId, findByText, UNSAFE_getByType } = render(<CameraScreen />);
      const saveButton = await findByTestId('save-meal-button');
      const cancelButton = await findByTestId('cancel-capture-review-button');
      const closeButton = await findByTestId('close-button');

      expect(await findByText('保存中...')).toBeTruthy();
      expect(UNSAFE_getByType(ActivityIndicator)).toBeTruthy();
      expect(saveButton.props.disabled).toBe(true);
      expect(saveButton.props.accessibilityRole).toBe('button');
      expect(saveButton.props.accessibilityLabel).toBe('保存中');
      expect(saveButton.props.accessibilityState).toEqual({ disabled: true, busy: true });
      expect(cancelButton.props.disabled).toBe(true);
      expect(cancelButton.props.accessibilityRole).toBe('button');
      expect(cancelButton.props.accessibilityState).toEqual({ disabled: true });
      expect(closeButton.props.disabled).toBe(true);
      expect(closeButton.props.accessibilityState).toEqual({ disabled: true });
    });

    test('shows the disabled reason when AI input assist is unavailable', async () => {
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
        })
      );
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          availability: {
            kind: 'disabled',
            reasonCode: 'setting_disabled',
            reason: '設定画面でAI入力補助をオンにすると利用できます。',
          },
        })
      );

      const { findByText, findByTestId } = render(<CameraScreen />);

      expect(await findByText('設定画面でAI入力補助をオンにすると利用できます。')).toBeTruthy();
      expect(await findByTestId('save-meal-button')).toBeTruthy();
    });

    test('passes applied AI metadata when the user saves the review', async () => {
      const onCaptureReviewSave = jest.fn().mockResolvedValue(undefined);
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
          onCaptureReviewSave,
        })
      );
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          appliedMetadata: {
            aiSource: 'mediapipe-static-image',
            aiConfidence: 0.93,
            appliedFields: ['mealName'],
          },
        })
      );

      const { findByTestId } = render(<CameraScreen />);

      fireEvent.press(await findByTestId('save-meal-button'));

      expect(onCaptureReviewSave).toHaveBeenCalledWith({
        aiMetadata: {
          aiSource: 'mediapipe-static-image',
          aiConfidence: 0.93,
          appliedFields: ['mealName'],
        },
      });
    });

    test('forwards comparisonSnapshot when saving capture review if available', async () => {
      const onCaptureReviewSave = jest.fn().mockResolvedValue(undefined);
      const comparisonSnapshot = {
        captureSource: 'camera' as const,
        photoTimestampMs: 1733800000000,
        availability: { kind: 'enabled' as const },
        predictions: createEmptyMultiModelPredictions('idle'),
        selection: { kind: 'unselected' as const },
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
      };
      (useCameraCapture as jest.Mock).mockReturnValue(
        createCaptureState({
          captureReview: createCaptureReview(),
          onCaptureReviewSave,
        })
      );
      (useMultiModelCaptureAssist as jest.Mock).mockReturnValue(
        createMultiModelAssistState({
          appliedMetadata: null,
          comparisonSnapshot,
        })
      );

      const { findByTestId } = render(<CameraScreen />);
      fireEvent.press(await findByTestId('save-meal-button'));

      expect(onCaptureReviewSave).toHaveBeenCalledWith({
        aiMetadata: null,
        comparisonSnapshot,
      });
    });
  });
});

describe('CameraScreen Web Mode', () => {
  let consoleLogSpy: jest.SpyInstance;

  beforeAll(() => {
    ReactNative.Platform.OS = 'web';

    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: jest.fn((tag: string) => {
          if (tag === 'canvas') {
            return {
              width: 800,
              height: 600,
              getContext: jest.fn(() => ({
                fillStyle: '',
                fillRect: jest.fn(),
                font: '',
                textAlign: '',
                fillText: jest.fn(),
              })),
              toDataURL: jest.fn(() => 'data:image/jpeg;base64,mockImageData'),
            };
          }

          return {};
        }),
      },
      writable: true,
    });

    globalThis.fetch = jest.fn(() =>
      Promise.resolve({
        blob: () => Promise.resolve(new Blob(['mock data'])),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
      })
    ) as unknown as typeof fetch;
  });

  beforeEach(() => {
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
    jest.clearAllMocks();
    mockCameraRef.current = null;
    (useCameraCapture as jest.Mock).mockReturnValue(createCaptureState());
    (useCameraPermission as jest.Mock).mockReturnValue(
      createPermissionState({
        permission: mockCameraPermissionsDenied,
        uiState: 'denied',
      })
    );
    (Camera.useCameraPermissions as jest.Mock).mockReturnValue([
      mockCameraPermissionsDenied,
      jest.fn().mockResolvedValue(mockCameraPermissionsDenied),
    ]);
    (MediaLibrary.getPermissionsAsync as jest.Mock).mockResolvedValue(
      mockMediaLibraryPermissionsGranted
    );
  });

  afterAll(() => {
    ReactNative.Platform.OS = 'ios';
    delete (globalThis as Record<string, unknown>).document;
    delete (globalThis as Record<string, unknown>).fetch;
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
  });

  test('renders camera controls without capture guide copy in web mode', async () => {
    const { queryByText } = render(<CameraScreen />);

    expect(queryByText('撮影範囲に料理を合わせてください')).toBeNull();
    expect(queryByText('ボタンをタップして撮影')).toBeNull();
  });
});
