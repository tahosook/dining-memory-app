import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { PermissionResponse } from 'expo-camera';
import * as Crypto from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';

// --- Controllable native boundary states ---
let mockCameraPermission: PermissionResponse | null = null;
const mockRequestCameraPermission = jest.fn<Promise<PermissionResponse>, []>();
const mockTakePictureAsync = jest.fn();
const mockFiles = new Map<string, string>();
let mockUuidSeq = 0;

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  const SafeAreaInsetsContext = ReactModule.createContext(insets);
  const SafeAreaFrameContext = ReactModule.createContext(frame);
  return {
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement(
        SafeAreaInsetsContext.Provider,
        { value: insets },
        ReactModule.createElement(SafeAreaFrameContext.Provider, { value: frame }, children)
      ),
    SafeAreaView: ({ children, ...props }: { children: React.ReactNode }) =>
      ReactModule.createElement(View, props, children),
    SafeAreaInsetsContext,
    SafeAreaFrameContext,
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => frame,
  };
});

jest.mock('expo-camera', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  const MockCameraView = ReactModule.forwardRef(
    (
      { children, ...props }: { children?: React.ReactNode },
      ref: React.Ref<{ takePictureAsync: typeof mockTakePictureAsync }>
    ) => {
      ReactModule.useImperativeHandle(ref, () => ({
        takePictureAsync: mockTakePictureAsync,
      }));
      return ReactModule.createElement(View, { ...props, testID: 'native-camera-view' }, children);
    }
  );
  MockCameraView.displayName = 'CameraView';
  return {
    CameraView: MockCameraView,
    useCameraPermissions: () => {
      const [permission, setPermission] = ReactModule.useState(mockCameraPermission);
      const requestPermission = ReactModule.useCallback(async () => {
        const next = await mockRequestCameraPermission();
        setPermission(next);
        return next;
      }, []);
      return [permission, requestPermission];
    },
  };
});

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: false, status: 'denied' })),
  getLastKnownPositionAsync: jest.fn(async () => null),
  getCurrentPositionAsync: jest.fn(async () => null),
}));

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///mock-documents/',
  cacheDirectory: 'file:///mock-cache/',
  EncodingType: { Base64: 'base64', UTF8: 'utf8' },
  getInfoAsync: jest.fn(async (uri: string) => ({
    exists: mockFiles.has(uri),
    uri,
    size: mockFiles.get(uri)?.length ?? 0,
  })),
  copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    mockFiles.set(to, mockFiles.get(from) ?? 'mock-jpeg-bytes');
  }),
  writeAsStringAsync: jest.fn(async (uri: string, content: string) => {
    mockFiles.set(uri, content);
  }),
  readAsStringAsync: jest.fn(async (uri: string) => mockFiles.get(uri) ?? ''),
  deleteAsync: jest.fn(async (uri: string) => {
    mockFiles.delete(uri);
  }),
  makeDirectoryAsync: jest.fn(async () => undefined),
  readDirectoryAsync: jest.fn(async () => []),
}));

jest.mock('@bam.tech/react-native-image-resizer', () => ({
  __esModule: true,
  default: {
    createResizedImage: jest.fn(async (uri: string) => ({
      uri: `${uri}.resized.jpg`,
      path: `${uri}.resized.jpg`,
      name: 'resized.jpg',
      size: 1024,
      width: 1280,
      height: 960,
    })),
  },
}));

jest.mock('react-native-reanimated', () => {
  const ReactNative = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: {
      View: ReactNative.View,
      createAnimatedComponent: (component: React.ComponentType<Record<string, unknown>>) =>
        component,
    },
    runOnJS: (callback: () => void) => callback,
    useAnimatedStyle: (callback: () => Record<string, unknown>) => callback(),
    useSharedValue: (value: unknown) => ({ value }),
    withSpring: (value: unknown) => value,
  };
});

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: jest.fn(() => ({
    getFirstSync: jest.fn(() => ({ user_version: 2 })),
    execSync: jest.fn(),
    getAllAsync: jest.fn(async () => []),
    getFirstAsync: jest.fn(async () => null),
    runAsync: jest.fn(async () => ({ changes: 0, lastInsertRowId: 0 })),
    withTransactionAsync: jest.fn(async (callback: () => Promise<void>) => callback()),
  })),
}));

// Keep real MealService / AppSettingsService logic while routing storage to the built-in in-memory DB.
jest.mock('../src/database/services/localDatabase', () => {
  const actual = jest.requireActual<typeof import('../src/database/services/localDatabase')>(
    '../src/database/services/localDatabase'
  );
  return {
    ...actual,
    isUsingNativeDatabase: () => false,
    getDatabase: () => null,
  };
});

// Mock only the Kotlin MediaPipe native module lookup (no native bridge in Jest).
jest.mock('../src/ai/mealInputAssist/mediapipeStaticImageTypes', () => {
  const actual = jest.requireActual<
    typeof import('../src/ai/mealInputAssist/mediapipeStaticImageTypes')
  >('../src/ai/mealInputAssist/mediapipeStaticImageTypes');
  return {
    ...actual,
    getMediaPipeMealInputAssistNativeModule: () => null,
  };
});

jest.mock('expo-media-library', () => ({
  Asset: { create: jest.fn(async () => ({ id: 'mock-asset-id' })) },
  Album: {
    get: jest.fn(async () => null),
    create: jest.fn(async () => ({ id: 'mock-album-id' })),
  },
  createAssetAsync: jest.fn(async () => ({ id: 'mock-asset-id' })),
  getPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
}));

import RootNavigator from '../src/navigation/RootNavigator';
import { MealService } from '../src/database/services/MealService';
import { resetInMemoryDatabase } from '../src/database/services/localDatabase';
import {
  __clearThumbnailQueueForTest,
  __waitForThumbnailQueueIdleForTest,
} from '../src/media/mealThumbnail';

function makePermission(
  overrides: Partial<PermissionResponse> & Pick<PermissionResponse, 'granted' | 'status'>
): PermissionResponse {
  return {
    expires: 'never',
    canAskAgain: overrides.status !== 'denied',
    ...overrides,
  };
}

describe('Core User Flows (real RootNavigator & real screens)', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    __clearThumbnailQueueForTest();
    resetInMemoryDatabase();
    mockFiles.clear();
    mockUuidSeq = 0;

    jest
      .mocked(Crypto.randomUUID)
      .mockImplementation(
        () => `00000000-0000-4000-8000-${String(++mockUuidSeq).padStart(12, '0')}`
      );

    mockCameraPermission = makePermission({
      granted: true,
      status: 'granted' as PermissionResponse['status'],
      canAskAgain: true,
    });
    mockRequestCameraPermission.mockResolvedValue(
      makePermission({
        granted: true,
        status: 'granted' as PermissionResponse['status'],
        canAskAgain: true,
      })
    );
    mockTakePictureAsync.mockImplementation(async () => {
      const uri = 'file:///mock-cache/captured-photo.jpg';
      mockFiles.set(uri, 'captured-bytes');
      return { uri, width: 1280, height: 960 };
    });

    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
  });

  afterEach(async () => {
    await __waitForThumbnailQueueIdleForTest();
    __clearThumbnailQueueForTest();
    alertSpy.mockRestore();
  });

  test('Flow 1: Capture -> Review -> Save -> Records -> Stats -> MealDetail -> Edit', async () => {
    const screen = render(<RootNavigator />);

    // 1. Real CameraScreen is active and capture button opens CaptureReview.
    const captureBtn = await screen.findByTestId('capture-button');
    await act(async () => {
      fireEvent.press(captureBtn);
    });

    expect(await screen.findByTestId('capture-review-container')).toBeTruthy();

    // 2. Enter meal details, cuisine, location, and notes.
    fireEvent.changeText(screen.getByTestId('meal-name-input'), '味噌ラーメン');
    fireEvent.press(screen.getByTestId('capture-review-cuisine-中華'));
    fireEvent.press(screen.getByTestId('location-input-trigger'));
    fireEvent.changeText(await screen.findByTestId('location-input'), '渋谷麺屋');
    fireEvent.press(screen.getByTestId('notes-input-trigger'));
    fireEvent.changeText(await screen.findByTestId('notes-input'), '濃厚スープ');

    // 3. Save triggers persistence + MealService.createMeal + automatic move to Records.
    await act(async () => {
      fireEvent.press(screen.getByTestId('save-meal-button'));
    });

    expect(await screen.findByText('食事記録')).toBeTruthy();
    expect(await screen.findByText('味噌ラーメン')).toBeTruthy();
    expect(screen.getByText('渋谷麺屋')).toBeTruthy();

    const savedMeals = await MealService.getRecentMeals(10);
    expect(savedMeals).toHaveLength(1);
    const mealId = savedMeals[0].id;

    // Verify real mealThumbnail queue runs after save and persists photo_thumbnail_path in DB.
    await waitFor(async () => {
      const mealWithThumb = await MealService.getMealById(mealId);
      expect(mealWithThumb?.photo_thumbnail_path).toMatch(/-thumb\.jpg$/);
    });

    // 4. Verify Stats tab reflects the newly saved takeout meal.
    await act(async () => {
      fireEvent.press(screen.getByText('統計'));
    });
    expect(await screen.findByText('統計サマリー')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('総記録数')).toBeTruthy();
      expect(screen.getByText(/今月は1件の食事を記録しました。/)).toBeTruthy();
      expect(screen.getByText('0%')).toBeTruthy();
      expect(screen.getByText('1. 中華')).toBeTruthy();
      expect(screen.getByText('1. 渋谷麺屋')).toBeTruthy();
    });

    // 5. Return to Records, open MealDetail, and edit the meal.
    await act(async () => {
      fireEvent.press(screen.getByText('記録'));
    });
    fireEvent.press(await screen.findByTestId(`meal-card-${mealId}`));
    expect(await screen.findByTestId('meal-detail-container')).toBeTruthy();
    expect(screen.getByText('濃厚スープ')).toBeTruthy();

    fireEvent.press(screen.getByTestId('meal-detail-edit-button'));
    fireEvent.changeText(
      await screen.findByTestId('detail-edit-meal-name-input'),
      '特製味噌ラーメン'
    );
    fireEvent.changeText(screen.getByTestId('detail-edit-notes-input'), 'チャーシュー追加');

    await act(async () => {
      fireEvent.press(screen.getByTestId('detail-edit-save-button'));
    });

    await waitFor(() => {
      expect(screen.getByText('特製味噌ラーメン')).toBeTruthy();
      expect(screen.getByText('チャーシュー追加')).toBeTruthy();
    });

    const updatedMeals = await MealService.getRecentMeals(10);
    expect(updatedMeals).toHaveLength(1);
    expect(updatedMeals[0].meal_name).toBe('特製味噌ラーメン');
    expect(updatedMeals[0].notes).toBe('チャーシュー追加');
    expect(updatedMeals[0].cuisine_type).toBe('中華');
    expect(updatedMeals[0].location_name).toBe('渋谷麺屋');
  });

  test('Flow 2: Add from Library -> Save as homemade -> Verify Stats -> Delete with confirm', async () => {
    const pickedUri = 'file:///mock-cache/library-oyakodon.jpg';
    mockFiles.set(pickedUri, 'library-bytes');
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: pickedUri,
          width: 1200,
          height: 900,
          fileName: 'library-oyakodon.jpg',
        },
      ],
    });

    const screen = render(<RootNavigator />);

    // 1. Add photo from library on CameraScreen.
    await act(async () => {
      fireEvent.press(await screen.findByTestId('add-photo-from-library-button'));
    });

    expect(await screen.findByTestId('capture-review-container')).toBeTruthy();
    expect(screen.getByText('選択した写真から記録を作成します')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('meal-name-input'), '親子丼');
    fireEvent(screen.getByTestId('homemade-switch'), 'valueChange', true);

    await act(async () => {
      fireEvent.press(screen.getByTestId('save-meal-button'));
    });

    // 2. Arrives at Records with the newly saved homemade meal and background thumbnail persisted.
    expect(await screen.findByText('親子丼')).toBeTruthy();
    expect(screen.getByText('自家製')).toBeTruthy();
    await waitFor(async () => {
      const saved = await MealService.getRecentMeals(10);
      expect(saved).toHaveLength(1);
      expect(saved[0].photo_thumbnail_path).toMatch(/-thumb\.jpg$/);
    });

    // 3. Stats reflects 100% homemade.
    await act(async () => {
      fireEvent.press(screen.getByText('統計'));
    });
    expect(await screen.findByText('統計サマリー')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('100%')).toBeTruthy();
    });

    // 4. Return to Records, open MealDetail, and delete after confirming Alert.
    await act(async () => {
      fireEvent.press(screen.getByText('記録'));
    });
    const meals = await MealService.getRecentMeals(10);
    expect(meals).toHaveLength(1);

    fireEvent.press(await screen.findByTestId(`meal-card-${meals[0].id}`));
    expect(await screen.findByTestId('meal-detail-container')).toBeTruthy();

    fireEvent.press(screen.getByTestId('meal-detail-delete-button'));
    expect(alertSpy).toHaveBeenCalled();

    const alertButtons = alertSpy.mock.calls[alertSpy.mock.calls.length - 1]?.[2] as
      Array<{ text?: string; style?: string; onPress?: () => void | Promise<void> }> | undefined;
    const destructiveButton = alertButtons?.find(btn => btn.style === 'destructive');
    expect(destructiveButton?.onPress).toBeDefined();

    await act(async () => {
      await destructiveButton?.onPress?.();
    });

    // 5. After deletion, MealDetail pops back to Records empty state and DB has 0 meals.
    expect(await screen.findByText('まだ食事記録がありません')).toBeTruthy();
    expect(await MealService.getRecentMeals(10)).toHaveLength(0);

    await act(async () => {
      fireEvent.press(screen.getByText('統計'));
    });
    await waitFor(() => {
      expect(screen.getByText('この期間の食事記録はまだありません。')).toBeTruthy();
    });
  });

  test('Flow 3: Search filter -> Open MealDetail from Search -> Adjacent meal navigation', async () => {
    const now = new Date();
    const t1 = new Date(now.getTime() - 1000 * 60 * 60);
    const t2 = new Date(now.getTime() - 1000 * 60 * 30);
    const t3 = new Date(now.getTime() - 1000 * 60 * 10);

    await MealService.createMeal({
      meal_name: 'サバの味噌煮',
      cuisine_type: '和食',
      is_homemade: true,
      photo_path: 'file:///mock-documents/maba.jpg',
      meal_datetime: t1,
    });
    await MealService.createMeal({
      meal_name: '鶏の唐揚げ定食',
      cuisine_type: '和食',
      is_homemade: false,
      photo_path: 'file:///mock-documents/karaage.jpg',
      meal_datetime: t2,
    });
    const newestHomemade = await MealService.createMeal({
      meal_name: '肉じゃが',
      cuisine_type: '和食',
      is_homemade: true,
      photo_path: 'file:///mock-documents/nikujaga.jpg',
      meal_datetime: t3,
    });

    const screen = render(<RootNavigator />);

    // 1. Switch to Search tab and verify all 3 meals are listed.
    fireEvent.press(screen.getByText('検索'));
    expect(await screen.findByText('3件')).toBeTruthy();

    // 2. Open filters and enable homemade-only filter (300ms debounce).
    fireEvent.press(screen.getByTestId('search-filter-toggle'));
    fireEvent(await screen.findByTestId('search-homemade-switch'), 'valueChange', true);

    await waitFor(() => {
      expect(screen.getByText('2件')).toBeTruthy();
    });
    expect(screen.getByText('条件あり')).toBeTruthy();

    // 3. Open the newest filtered result into shared MealDetail.
    fireEvent.press(screen.getByTestId(`search-result-${newestHomemade.id}`));
    expect(await screen.findByTestId('meal-detail-container')).toBeTruthy();
    expect(screen.getByText('肉じゃが')).toBeTruthy();
    expect(screen.getByText('1 / 2')).toBeTruthy();

    // 4. Navigate to the next filtered meal (サバの味噌煮; 鶏の唐揚げ定食 must be excluded).
    fireEvent.press(screen.getByTestId('meal-detail-photo-nav-next'));
    expect(await screen.findByText('サバの味噌煮')).toBeTruthy();
    expect(screen.getByText('2 / 2')).toBeTruthy();
    expect(screen.queryByText('鶏の唐揚げ定食')).toBeNull();
  });

  test('Flow 4: Camera permission (needs_request -> denied) and Settings unavailable AI state', async () => {
    mockCameraPermission = makePermission({
      granted: false,
      status: 'undetermined' as PermissionResponse['status'],
      canAskAgain: true,
    });
    mockRequestCameraPermission.mockImplementationOnce(async () => {
      mockCameraPermission = makePermission({
        granted: false,
        status: 'denied' as PermissionResponse['status'],
        canAskAgain: false,
      });
      return mockCameraPermission;
    });

    const screen = render(<RootNavigator />);

    // 1. Undetermined camera permission shows explanation and explicit CTA.
    expect(await screen.findByText('撮影を始めるにはカメラ権限が必要です')).toBeTruthy();
    const requestBtn = screen.getByTestId('request-camera-permission-button');

    // 2. Request permission -> denied transition displays settings recovery UI.
    await act(async () => {
      fireEvent.press(requestBtn);
    });

    expect(await screen.findByText('カメラ権限がオフになっています')).toBeTruthy();
    expect(screen.getByTestId('open-camera-settings-button')).toBeTruthy();

    // 3. Navigate to Settings tab and verify privacy, honest AI unavailable status, and data management.
    fireEvent.press(screen.getByText('設定'));
    expect(await screen.findByText('AI入力補助')).toBeTruthy();
    expect(await screen.findByText('データ管理')).toBeTruthy();
    expect(screen.getByTestId('settings-export-backup-button')).toBeTruthy();
    expect(screen.getByTestId('settings-import-backup-button')).toBeTruthy();
    // Without native MediaPipe bridge, AI toggle must stay hidden (no silent fallback).
    expect(screen.queryByTestId('ai-input-assist-toggle')).toBeNull();
  });
});
