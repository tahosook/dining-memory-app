import ImageResizer from '@bam.tech/react-native-image-resizer';
import { getInfoAsync } from 'expo-file-system/legacy';
import {
  ensureMealThumbnail,
  requestMealThumbnail,
  requestMealThumbnails,
  MAX_CONCURRENT_THUMBNAILS,
  CONCURRENCY_LIMIT,
  THUMBNAIL_CHECK_CHUNK_SIZE,
  __clearThumbnailQueueForTest,
  __waitForThumbnailQueueIdleForTest,
} from '../src/media/mealThumbnail';
import { persistThumbnailToStablePath } from '../src/media/photoStorage';
import { cleanupTempFile } from '../src/media/tempFiles';
import { MealService } from '../src/database/services/MealService';
import { getMealListImageUri } from '../src/utils/mealImage';
import type { Meal } from '../src/types/MealTypes';

jest.mock('@bam.tech/react-native-image-resizer', () => ({
  __esModule: true,
  default: {
    createResizedImage: jest.fn(),
  },
}));

jest.mock('expo-file-system/legacy', () => ({
  getInfoAsync: jest.fn(),
}));

jest.mock('../src/media/photoStorage', () => ({
  persistThumbnailToStablePath: jest.fn(),
  resolveThumbnailDestinationUri: jest.fn((uri: string) => uri.replace(/\.jpg$/, '-thumb.jpg')),
}));

jest.mock('../src/media/tempFiles', () => ({
  cleanupTempFile: jest.fn(),
}));

jest.mock('../src/database/services/MealService', () => ({
  MealService: {
    getMealById: jest.fn(),
    updateMeal: jest.fn(),
    updateMealThumbnail: jest.fn(),
  },
}));

function createMockMeal(overrides: Partial<Meal> = {}): Meal {
  return {
    id: 'meal-1',
    uuid: 'uuid-meal-1',
    meal_name: 'Test Meal',
    photo_path: 'file:///docs/meal-1.jpg',
    photo_thumbnail_path: undefined,
    meal_datetime: new Date().getTime(),
    is_homemade: false,
    is_deleted: false,
    created_at: Date.now(),
    updated_at: Date.now(),
    ...overrides,
  };
}

describe('mealThumbnail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __clearThumbnailQueueForTest();

    (getInfoAsync as jest.Mock).mockResolvedValue({ exists: true });
    (ImageResizer.createResizedImage as jest.Mock).mockResolvedValue({
      uri: 'file:///tmp/resized-thumb.jpg',
      path: '/tmp/resized-thumb.jpg',
      width: 320,
      height: 240,
    });
    (persistThumbnailToStablePath as jest.Mock).mockResolvedValue('file:///docs/meal-1-thumb.jpg');
    (cleanupTempFile as jest.Mock).mockResolvedValue(undefined);
    (MealService.updateMealThumbnail as jest.Mock).mockResolvedValue(true);
  });

  describe('ensureMealThumbnail', () => {
    test('generates thumbnail, saves to stable path, updates DB, and cleans up temp file', async () => {
      const meal = createMockMeal();
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);

      const result = await ensureMealThumbnail('meal-1');

      expect(result).toBe('file:///docs/meal-1-thumb.jpg');
      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///docs/meal-1.jpg',
        320,
        320,
        'JPEG',
        70,
        0,
        undefined,
        true,
        { mode: 'contain', onlyScaleDown: true }
      );
      expect(persistThumbnailToStablePath).toHaveBeenCalledWith(
        'file:///tmp/resized-thumb.jpg',
        'file:///docs/meal-1.jpg'
      );
      expect(cleanupTempFile).toHaveBeenCalledWith('file:///tmp/resized-thumb.jpg');
      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/meal-1-thumb.jpg',
        'file:///docs/meal-1.jpg'
      );
    });

    test('returns existing photo_thumbnail_path if file already exists', async () => {
      const meal = createMockMeal({
        photo_thumbnail_path: 'file:///docs/meal-1-thumb.jpg',
      });
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);
      (getInfoAsync as jest.Mock).mockResolvedValue({ exists: true });

      const result = await ensureMealThumbnail('meal-1');

      expect(result).toBe('file:///docs/meal-1-thumb.jpg');
      expect(ImageResizer.createResizedImage).not.toHaveBeenCalled();
      expect(MealService.updateMealThumbnail).not.toHaveBeenCalled();
    });

    test('regenerates thumbnail if photo_thumbnail_path is set but file does not exist', async () => {
      const meal = createMockMeal({
        photo_thumbnail_path: 'file:///docs/meal-1-thumb.jpg',
      });
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);
      // First call is thumbnail path check (does not exist), second is original photo check (exists)
      (getInfoAsync as jest.Mock)
        .mockResolvedValueOnce({ exists: false })
        .mockResolvedValueOnce({ exists: true });

      const result = await ensureMealThumbnail('meal-1');

      expect(result).toBe('file:///docs/meal-1-thumb.jpg');
      expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(1);
      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/meal-1-thumb.jpg',
        'file:///docs/meal-1.jpg'
      );
    });

    test('skips thumbnail generation if original photo file does not exist', async () => {
      const meal = createMockMeal();
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);
      (getInfoAsync as jest.Mock).mockResolvedValue({ exists: false });

      const result = await ensureMealThumbnail('meal-1');

      expect(result).toBeNull();
      expect(ImageResizer.createResizedImage).not.toHaveBeenCalled();
      expect(MealService.updateMealThumbnail).not.toHaveBeenCalled();
    });

    test('preserves meal and returns null if ImageResizer fails', async () => {
      const meal = createMockMeal();
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);
      (ImageResizer.createResizedImage as jest.Mock).mockRejectedValueOnce(
        new Error('Out of memory')
      );

      const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());

      const result = await ensureMealThumbnail('meal-1');

      expect(result).toBeNull();
      expect(MealService.updateMealThumbnail).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Meal thumbnail generation failed:',
        expect.any(Error)
      );

      consoleWarnSpy.mockRestore();
    });
  });

  describe('In-flight Guard', () => {
    test('reuses existing in-flight Promise for identical mealId and does not run ImageResizer twice', async () => {
      let resolveResizer!: (value: any) => void;
      const resizerPromise = new Promise(resolve => {
        resolveResizer = resolve;
      });
      (ImageResizer.createResizedImage as jest.Mock).mockReturnValue(resizerPromise);

      const meal = createMockMeal();
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);

      const promise1 = ensureMealThumbnail('meal-1');
      const promise2 = ensureMealThumbnail('meal-1');

      // Both should be the exact same promise instance
      expect(promise1).toBe(promise2);

      resolveResizer({
        uri: 'file:///tmp/resized-thumb.jpg',
        path: '/tmp/resized-thumb.jpg',
        width: 320,
        height: 240,
      });

      const [res1, res2] = await Promise.all([promise1, promise2]);
      expect(res1).toBe('file:///docs/meal-1-thumb.jpg');
      expect(res2).toBe('file:///docs/meal-1-thumb.jpg');
      expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(1);
    });
  });

  describe('Concurrency Limit', () => {
    test(`does not execute more than ${MAX_CONCURRENT_THUMBNAILS} tasks concurrently`, async () => {
      const activeTaskPeak = { current: 0, peak: 0 };
      const deferredList: Array<() => void> = [];

      (ImageResizer.createResizedImage as jest.Mock).mockImplementation(() => {
        activeTaskPeak.current += 1;
        if (activeTaskPeak.current > activeTaskPeak.peak) {
          activeTaskPeak.peak = activeTaskPeak.current;
        }

        return new Promise(resolve => {
          deferredList.push(() => {
            activeTaskPeak.current -= 1;
            resolve({
              uri: 'file:///tmp/resized-thumb.jpg',
              path: '/tmp/resized-thumb.jpg',
              width: 320,
              height: 240,
            });
          });
        });
      });

      (MealService.getMealById as jest.Mock).mockImplementation(async (id: string) => {
        return createMockMeal({ id, photo_path: `file:///docs/${id}.jpg` });
      });

      // Enqueue 5 meals
      const promises = [
        ensureMealThumbnail('meal-1'),
        ensureMealThumbnail('meal-2'),
        ensureMealThumbnail('meal-3'),
        ensureMealThumbnail('meal-4'),
        ensureMealThumbnail('meal-5'),
      ];

      // Wait a tick for queue pump
      await new Promise(r => setTimeout(r, 10));

      // Peak active should not exceed MAX_CONCURRENT_THUMBNAILS (2)
      expect(activeTaskPeak.peak).toBeLessThanOrEqual(MAX_CONCURRENT_THUMBNAILS);
      expect(deferredList.length).toBe(MAX_CONCURRENT_THUMBNAILS);

      // Resolve the running ones one by one
      while (deferredList.length > 0) {
        const resolveFn = deferredList.shift();
        resolveFn?.();
        await new Promise(r => setTimeout(r, 10));
      }

      await Promise.all(promises);
      expect(activeTaskPeak.peak).toBeLessThanOrEqual(MAX_CONCURRENT_THUMBNAILS);
      expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(5);
    });
  });

  describe('Photo Generation and Race Conditions', () => {
    test('Case A: standard flow generates thumbnail and persists to DB', async () => {
      const meal = createMockMeal({
        photo_path: 'file:///docs/photo-A.jpg',
      });
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);
      (persistThumbnailToStablePath as jest.Mock).mockResolvedValue(
        'file:///docs/photo-A-thumb.jpg'
      );
      (MealService.updateMealThumbnail as jest.Mock).mockResolvedValue(true);

      const result = await ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');

      expect(result).toBe('file:///docs/photo-A-thumb.jpg');
      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/photo-A-thumb.jpg',
        'file:///docs/photo-A.jpg'
      );
    });

    test('Case B: rotation before thumbnail request generates thumbnail for new photo B', async () => {
      const rotatedMeal = createMockMeal({
        photo_path: 'file:///docs/photo-B.jpg',
        photo_thumbnail_path: undefined,
      });
      (MealService.getMealById as jest.Mock).mockResolvedValue(rotatedMeal);
      (persistThumbnailToStablePath as jest.Mock).mockResolvedValue(
        'file:///docs/photo-B-thumb.jpg'
      );
      (MealService.updateMealThumbnail as jest.Mock).mockResolvedValue(true);

      const result = await ensureMealThumbnail('meal-1', 'file:///docs/photo-B.jpg');

      expect(result).toBe('file:///docs/photo-B-thumb.jpg');
      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///docs/photo-B.jpg',
        320,
        320,
        'JPEG',
        70,
        0,
        undefined,
        true,
        { mode: 'contain', onlyScaleDown: true }
      );
      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/photo-B-thumb.jpg',
        'file:///docs/photo-B.jpg'
      );
    });

    test('Case C (Critical Race): rotation occurs while thumbnail A is generating; A is discarded as stale and B is independently generated and saved', async () => {
      let currentDbPhoto = 'file:///docs/photo-A.jpg';
      let currentDbThumbnail: string | null = null;
      const isDeleted = 0;

      (MealService.getMealById as jest.Mock).mockImplementation(async (id: string) => {
        return createMockMeal({
          id,
          photo_path: currentDbPhoto,
          photo_thumbnail_path: currentDbThumbnail ?? undefined,
          is_deleted: Boolean(isDeleted),
        });
      });

      (MealService.updateMealThumbnail as jest.Mock).mockImplementation(
        async (_id: string, thumbPath: string, expectedPhoto: string) => {
          if (currentDbPhoto === expectedPhoto && !isDeleted) {
            currentDbThumbnail = thumbPath;
            return true;
          }
          return false;
        }
      );

      let resolveResizerA!: (val: any) => void;
      const resizerPromiseA = new Promise(resolve => {
        resolveResizerA = resolve;
      });

      let resolveResizerB!: (val: any) => void;
      const resizerPromiseB = new Promise(resolve => {
        resolveResizerB = resolve;
      });

      (ImageResizer.createResizedImage as jest.Mock).mockImplementation((sourceUri: string) => {
        if (sourceUri === 'file:///docs/photo-A.jpg') {
          return resizerPromiseA;
        }
        if (sourceUri === 'file:///docs/photo-B.jpg') {
          return resizerPromiseB;
        }
        return Promise.resolve({ uri: 'file:///tmp/resized-default.jpg' });
      });

      (persistThumbnailToStablePath as jest.Mock).mockImplementation(
        async (_tempUri: string, originalUri: string) => {
          return originalUri.replace('.jpg', '-thumb.jpg');
        }
      );

      // 1. Generation A starts for photo A
      const promiseA = ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');

      // 2. While A is in-flight, user rotates photo to B in DB
      currentDbPhoto = 'file:///docs/photo-B.jpg';
      currentDbThumbnail = null;

      // 3. Generation B starts for new photo generation B
      const promiseB = ensureMealThumbnail('meal-1', 'file:///docs/photo-B.jpg');

      // Assert that A and B are treated as separate photo generations
      expect(promiseA).not.toBe(promiseB);

      // 4. A completes (generates photo-A-thumb.jpg, but DB rejects it as stale)
      resolveResizerA({
        uri: 'file:///tmp/resized-A.jpg',
        path: '/tmp/resized-A.jpg',
        width: 320,
        height: 320,
      });

      const resultA = await promiseA;
      // Stale generation returns null
      expect(resultA).toBeNull();
      // Stale thumbnail file is safely cleaned up
      expect(cleanupTempFile).toHaveBeenCalledWith('file:///docs/photo-A-thumb.jpg');
      // Old thumbnail A is NOT saved to the DB for meal-1
      expect(currentDbThumbnail).toBeNull();

      // 5. B completes (generates photo-B-thumb.jpg, DB accepts it)
      resolveResizerB({
        uri: 'file:///tmp/resized-B.jpg',
        path: '/tmp/resized-B.jpg',
        width: 320,
        height: 320,
      });

      const resultB = await promiseB;
      expect(resultB).toBe('file:///docs/photo-B-thumb.jpg');
      // DB state is correctly updated to photo B's thumbnail
      expect(currentDbThumbnail).toBe('file:///docs/photo-B-thumb.jpg');
      // Current thumbnail B is NOT cleaned up
      expect(cleanupTempFile).not.toHaveBeenCalledWith('file:///docs/photo-B-thumb.jpg');
    });

    test('Case D: rotated photo regenerates thumbnail when photo_thumbnail_path is reset to null', async () => {
      const rotatedMeal = createMockMeal({
        id: 'meal-1',
        photo_path: 'file:///docs/photo-rotated.jpg',
        photo_thumbnail_path: undefined,
      });
      (MealService.getMealById as jest.Mock).mockResolvedValue(rotatedMeal);
      (persistThumbnailToStablePath as jest.Mock).mockResolvedValue(
        'file:///docs/photo-rotated-thumb.jpg'
      );
      (MealService.updateMealThumbnail as jest.Mock).mockResolvedValue(true);

      const result = await ensureMealThumbnail('meal-1', 'file:///docs/photo-rotated.jpg');

      expect(result).toBe('file:///docs/photo-rotated-thumb.jpg');
      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///docs/photo-rotated.jpg',
        320,
        320,
        'JPEG',
        70,
        0,
        undefined,
        true,
        { mode: 'contain', onlyScaleDown: true }
      );
      expect(persistThumbnailToStablePath).toHaveBeenCalledWith(
        'file:///tmp/resized-thumb.jpg',
        'file:///docs/photo-rotated.jpg'
      );
      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/photo-rotated-thumb.jpg',
        'file:///docs/photo-rotated.jpg'
      );
    });

    test('Case F: meal is deleted while thumbnail is generating; thumbnail is not saved to DB and temp file is cleaned up', async () => {
      let isDeleted = 0;
      (MealService.getMealById as jest.Mock).mockImplementation(async () =>
        createMockMeal({
          id: 'meal-1',
          photo_path: 'file:///docs/photo-A.jpg',
          is_deleted: Boolean(isDeleted),
        })
      );
      (MealService.updateMealThumbnail as jest.Mock).mockImplementation(
        async (_id: string, _thumbPath: string, _expectedPhoto: string) => {
          if (!isDeleted) {
            return true;
          }
          return false;
        }
      );

      let resolveThumbnailSave!: (uri: string) => void;
      const thumbnailSavePromise = new Promise<string>(resolve => {
        resolveThumbnailSave = resolve;
      });
      (persistThumbnailToStablePath as jest.Mock).mockReturnValue(thumbnailSavePromise);

      const promise = ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');

      // Meal is deleted before thumbnail completes
      isDeleted = 1;

      resolveThumbnailSave('file:///docs/photo-A-thumb.jpg');

      const result = await promise;
      expect(result).toBeNull();
      // Safe cleanup of generated file
      expect(cleanupTempFile).toHaveBeenCalledWith('file:///docs/photo-A-thumb.jpg');
    });

    test('Case G: duplicate requests for identical photo generation are deduplicated, while different generations execute independently with distinct promises and sources', async () => {
      let currentMealPhoto = 'file:///docs/photo-A.jpg';
      (MealService.getMealById as jest.Mock).mockImplementation(async (id: string) => {
        return createMockMeal({ id, photo_path: currentMealPhoto });
      });

      let resolveResizerA!: (value: any) => void;
      const resizerPromiseA = new Promise(resolve => {
        resolveResizerA = resolve;
      });

      let resolveResizerB!: (value: any) => void;
      const resizerPromiseB = new Promise(resolve => {
        resolveResizerB = resolve;
      });

      (ImageResizer.createResizedImage as jest.Mock).mockImplementation((sourceUri: string) => {
        if (sourceUri === 'file:///docs/photo-A.jpg') {
          return resizerPromiseA;
        }
        if (sourceUri === 'file:///docs/photo-B.jpg') {
          return resizerPromiseB;
        }
        return Promise.resolve({ uri: 'file:///tmp/resized-default.jpg' });
      });

      (persistThumbnailToStablePath as jest.Mock).mockImplementation(
        async (_tempUri: string, originalUri: string) => {
          return originalUri.replace('.jpg', '-thumb.jpg');
        }
      );

      // 1. Multiple duplicate requests for Generation A
      const reqA1 = ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');
      const reqA2 = ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');
      const reqA3 = ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');

      // Assert identical promise deduplication for generation A
      expect(reqA1).toBe(reqA2);
      expect(reqA2).toBe(reqA3);

      // Wait a microtask so Generation A passes getMealById and reaches createResizedImage (resizerPromiseA)
      await new Promise(r => setTimeout(r, 10));

      // 2. Photo is rotated to B in DB, and multiple duplicate requests are made for Generation B
      currentMealPhoto = 'file:///docs/photo-B.jpg';
      const reqB1 = ensureMealThumbnail('meal-1', 'file:///docs/photo-B.jpg');
      const reqB2 = ensureMealThumbnail('meal-1', 'file:///docs/photo-B.jpg');

      // Assert identical promise deduplication for generation B
      expect(reqB1).toBe(reqB2);

      // Assert A and B are completely distinct promise instances (separate photo generations)
      expect(reqB1).not.toBe(reqA1);

      // Wait a microtask so Generation B reaches createResizedImage (resizerPromiseB)
      await new Promise(r => setTimeout(r, 10));

      // 3. Verify independent execution and distinct sources
      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///docs/photo-A.jpg',
        320,
        320,
        'JPEG',
        70,
        0,
        undefined,
        true,
        { mode: 'contain', onlyScaleDown: true }
      );

      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///docs/photo-B.jpg',
        320,
        320,
        'JPEG',
        70,
        0,
        undefined,
        true,
        { mode: 'contain', onlyScaleDown: true }
      );

      // ImageResizer was called exactly once for A and once for B (deduplication verified)
      expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(2);

      // 4. Verify independent resolution: Resolve A while B remains pending
      let aResolved = false;
      let bResolved = false;

      reqA1.then(() => {
        aResolved = true;
      });
      reqB1.then(() => {
        bResolved = true;
      });

      resolveResizerA({
        uri: 'file:///tmp/resized-A.jpg',
        path: '/tmp/resized-A.jpg',
        width: 320,
        height: 240,
      });

      const [resA1, resA2, resA3] = await Promise.all([reqA1, reqA2, reqA3]);
      expect(aResolved).toBe(true);
      expect(bResolved).toBe(false); // B must remain pending independently!
      expect(resA1).toBe('file:///docs/photo-A-thumb.jpg');
      expect(resA2).toBe('file:///docs/photo-A-thumb.jpg');
      expect(resA3).toBe('file:///docs/photo-A-thumb.jpg');

      // 5. Resolve B independently
      resolveResizerB({
        uri: 'file:///tmp/resized-B.jpg',
        path: '/tmp/resized-B.jpg',
        width: 320,
        height: 240,
      });

      const [resB1, resB2] = await Promise.all([reqB1, reqB2]);
      expect(bResolved).toBe(true);
      expect(resB1).toBe('file:///docs/photo-B-thumb.jpg');
      expect(resB2).toBe('file:///docs/photo-B-thumb.jpg');

      // 6. Verify persistThumbnailToStablePath and MealService.updateMealThumbnail called with respective sources
      expect(persistThumbnailToStablePath).toHaveBeenCalledWith(
        'file:///tmp/resized-A.jpg',
        'file:///docs/photo-A.jpg'
      );
      expect(persistThumbnailToStablePath).toHaveBeenCalledWith(
        'file:///tmp/resized-B.jpg',
        'file:///docs/photo-B.jpg'
      );

      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/photo-A-thumb.jpg',
        'file:///docs/photo-A.jpg'
      );
      expect(MealService.updateMealThumbnail).toHaveBeenCalledWith(
        'meal-1',
        'file:///docs/photo-B-thumb.jpg',
        'file:///docs/photo-B.jpg'
      );
    });

    test('cleans up stable thumbnail and returns null when DB update throws an error without destroying meal', async () => {
      const meal = createMockMeal({
        photo_path: 'file:///docs/photo-A.jpg',
      });
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);
      (persistThumbnailToStablePath as jest.Mock).mockResolvedValue(
        'file:///docs/photo-A-thumb.jpg'
      );
      (MealService.updateMealThumbnail as jest.Mock).mockRejectedValue(
        new Error('Disk I/O error during DB UPDATE')
      );

      const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());

      const result = await ensureMealThumbnail('meal-1', 'file:///docs/photo-A.jpg');

      // Exception does not leak out, returns null
      expect(result).toBeNull();
      // Created stable thumbnail is safely cleaned up
      expect(cleanupTempFile).toHaveBeenCalledWith('file:///docs/photo-A-thumb.jpg');
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Failed to update meal thumbnail in DB:',
        expect.any(Error)
      );

      consoleWarnSpy.mockRestore();
    });
  });

  describe('Fallback and Resilience', () => {
    test('getMealListImageUri falls back to original photo when thumbnail is absent or failed', () => {
      const mealWithoutThumb = createMockMeal({ photo_thumbnail_path: undefined });
      expect(getMealListImageUri(mealWithoutThumb)).toBe('file:///docs/meal-1.jpg');

      const mealWithThumb = createMockMeal({
        photo_thumbnail_path: 'file:///docs/meal-1-thumb.jpg',
      });
      expect(getMealListImageUri(mealWithThumb)).toBe('file:///docs/meal-1-thumb.jpg');
    });
  });

  describe('Lazy Fill (requestMealThumbnails)', () => {
    test('detects meals without thumbnail and triggers background generation', async () => {
      const meals = [
        createMockMeal({ id: 'meal-1', photo_thumbnail_path: undefined }),
        createMockMeal({ id: 'meal-2', photo_thumbnail_path: 'file:///docs/meal-2-thumb.jpg' }),
      ];

      (MealService.getMealById as jest.Mock).mockImplementation(async (id: string) => {
        return meals.find(m => m.id === id) ?? null;
      });

      (getInfoAsync as jest.Mock).mockImplementation(async (uri: string) => {
        // Original photos exist for both, meal-2 has existing thumbnail, meal-1 does not
        if (uri.includes('-thumb.jpg')) {
          return { exists: uri.includes('meal-2') };
        }
        return { exists: true };
      });

      const onGenerated = jest.fn();
      requestMealThumbnails(meals, { onGenerated });

      // Wait for async queue execution
      await new Promise(r => setTimeout(r, 50));

      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///docs/meal-1.jpg',
        expect.any(Number),
        expect.any(Number),
        expect.any(String),
        expect.any(Number),
        expect.any(Number),
        undefined,
        true,
        expect.any(Object)
      );
      // meal-2 already has thumbnail with file existing, so it was not regenerated
      expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(1);
    });

    test('requestMealThumbnail calls onGenerated callback on completion', async () => {
      const meal = createMockMeal({ id: 'meal-callback' });
      (MealService.getMealById as jest.Mock).mockResolvedValue(meal);

      const onGenerated = jest.fn();
      requestMealThumbnail('meal-callback', { onGenerated });

      await new Promise(r => setTimeout(r, 50));

      expect(onGenerated).toHaveBeenCalledWith('meal-callback', 'file:///docs/meal-1-thumb.jpg');
    });

    test('processes meals in chunks of THUMBNAIL_CHECK_CHUNK_SIZE, continues across chunks, isolates individual getInfoAsync failures, and processes all candidates', async () => {
      expect(CONCURRENCY_LIMIT).toBe(25);
      expect(THUMBNAIL_CHECK_CHUNK_SIZE).toBe(25);
      expect(MAX_CONCURRENT_THUMBNAILS).toBe(2);

      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      // Create 60 meals (chunks of 25, 25, 10)
      const TOTAL_MEALS = 60;
      const meals = Array.from({ length: TOTAL_MEALS }, (_, i) =>
        createMockMeal({
          id: `meal-bulk-${i}`,
          photo_path: `file:///docs/meal-bulk-${i}.jpg`,
          photo_thumbnail_path: `file:///docs/meal-bulk-${i}-thumb.jpg`,
        })
      );

      (MealService.getMealById as jest.Mock).mockImplementation(async (id: string) => {
        return meals.find(m => m.id === id) ?? null;
      });

      let activeBatchChecks = 0;
      let maxActiveBatchChecks = 0;
      const batchInspectedUris = new Set<string>();
      let completedInChunk1 = 0;
      let chunk1Completed = false;
      let chunk2StartedBeforeChunk1Completed = false;
      const failingIndex = 5; // One meal in chunk 1: getInfoAsync throws
      const rejectedIndex = 30; // One meal in chunk 2: property access throws, rejecting map promise

      const rawPropertyError = new Error('Unexpected property failure');
      (rawPropertyError as unknown as Record<string, unknown>).uri = 'file:///docs/corrupt.jpg';
      (rawPropertyError as unknown as Record<string, unknown>).path = '/Users/dev/corrupt.jpg';

      let hasThrown = false;
      Object.defineProperty(meals[rejectedIndex], 'photo_thumbnail_path', {
        get() {
          if (!hasThrown) {
            hasThrown = true;
            throw rawPropertyError;
          }
          return undefined;
        },
      });

      (getInfoAsync as jest.Mock).mockImplementation(async (uri: string) => {
        // Track the bulk inspection phase of requestMealThumbnails
        if (uri.includes('-thumb.jpg')) {
          const mealIndex = parseInt(uri.match(/meal-bulk-(\d+)/)?.[1] ?? '-1', 10);
          if (mealIndex >= CONCURRENCY_LIMIT && !chunk1Completed) {
            chunk2StartedBeforeChunk1Completed = true;
          }

          activeBatchChecks++;
          if (activeBatchChecks > maxActiveBatchChecks) {
            maxActiveBatchChecks = activeBatchChecks;
          }
          batchInspectedUris.add(uri);

          // Yield to event loop allowing concurrent promises within the chunk to overlap
          await new Promise<void>(resolve => setImmediate(resolve));

          activeBatchChecks--;

          if (mealIndex < CONCURRENCY_LIMIT) {
            completedInChunk1++;
            if (completedInChunk1 === CONCURRENCY_LIMIT) {
              chunk1Completed = true;
            }
          }

          if (uri.includes(`meal-bulk-${failingIndex}-thumb.jpg`)) {
            throw new Error('Disk read failure during existence check');
          }
          return { exists: false };
        }

        return { exists: true };
      });

      let completedThumbnails = 0;
      let finishGeneration: () => void;
      const allGeneratedPromise = new Promise<void>(resolve => {
        finishGeneration = resolve;
      });

      const onGenerated = jest.fn(() => {
        completedThumbnails++;
        if (completedThumbnails === TOTAL_MEALS) {
          finishGeneration();
        }
      });

      // Directly await bulk chunked inspection without fixed sleeps
      await requestMealThumbnails(meals, { onGenerated });
      // Directly await queue generation to finish all thumbnails
      await allGeneratedPromise;

      // a) 並列実行数が意図した上限 (CONCURRENCY_LIMIT = 25) を超えない
      expect(maxActiveBatchChecks).toBeLessThanOrEqual(CONCURRENCY_LIMIT);
      expect(maxActiveBatchChecks).toBe(CONCURRENCY_LIMIT);

      // b) 25件を超えた候補（chunk 2以降）は前のchunk完了後に処理される
      expect(chunk2StartedBeforeChunk1Completed).toBe(false);

      // c) 最終的に全候補の検査が継続して行われた (chunkをまたいで継続)
      expect(batchInspectedUris.size).toBe(TOTAL_MEALS - 1);

      // d) 1件の失敗や拒否が他の項目を止めず、エラーもsanitizeLogObject経由で警告出力される
      expect(warnSpy).toHaveBeenCalledWith(
        'Failed to inspect meal for thumbnail backfill in chunk:',
        expect.any(Error)
      );
      const warnCall = warnSpy.mock.calls.find(c =>
        String(c[0]).includes('Failed to inspect meal for thumbnail backfill in chunk:')
      );
      expect(warnCall).toBeDefined();
      const sanitizedErr = warnCall?.[1] as Error & { uri?: string; path?: string };
      expect(sanitizedErr).not.toBe(rawPropertyError);
      expect(sanitizedErr.uri).toBe('file://.../corrupt.jpg');
      expect(sanitizedErr.path).toBe('[MASKED_PATH]/corrupt.jpg');

      // e) 1件の失敗 (failingIndex) や拒否 (rejectedIndex) が他の項目を止めず、全候補に対して処理が試みられた
      expect(ImageResizer.createResizedImage).toHaveBeenCalledTimes(TOTAL_MEALS);
      expect(onGenerated).toHaveBeenCalledTimes(TOTAL_MEALS);

      warnSpy.mockRestore();
    });

    test('sanitizes photo paths in warning logs when original photo is missing or inspection throws', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());

      try {
        (MealService.getMealById as jest.Mock).mockResolvedValueOnce(
          createMockMeal({
            id: 'meal-1',
            photo_path: 'file:///Users/alice/Documents/meal-missing.jpg',
          })
        );
        (getInfoAsync as jest.Mock).mockResolvedValueOnce({ exists: false });
        const missingResult = await ensureMealThumbnail(
          'meal-1',
          'file:///Users/alice/Documents/meal-missing.jpg'
        );
        expect(missingResult).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith(
          'Original photo does not exist for meal thumbnail generation:',
          'file://.../meal-missing.jpg'
        );

        warnSpy.mockClear();

        (MealService.getMealById as jest.Mock).mockResolvedValueOnce(
          createMockMeal({
            id: 'meal-2',
            photo_path: 'file:///Users/alice/Documents/meal-unreadable.jpg',
          })
        );
        (getInfoAsync as jest.Mock).mockRejectedValueOnce(new Error('Permission error'));
        const errorResult = await ensureMealThumbnail(
          'meal-2',
          'file:///Users/alice/Documents/meal-unreadable.jpg'
        );
        expect(errorResult).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith(
          'Failed to verify original photo for meal thumbnail generation:',
          'file://.../meal-unreadable.jpg'
        );

        const serializedLogs = warnSpy.mock.calls.flat().map(arg => String(arg));
        expect(serializedLogs.join(' ')).not.toContain('/Users/alice');
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('test queue cleanup safety', () => {
    test('__waitForThumbnailQueueIdleForTest waits until in-flight tasks finish', async () => {
      let resolveResize!: (value: {
        uri: string;
        path: string;
        width: number;
        height: number;
      }) => void;
      let markResizeStarted!: () => void;
      const resizeStarted = new Promise<void>(resolve => {
        markResizeStarted = resolve;
      });
      (ImageResizer.createResizedImage as jest.Mock).mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveResize = resolve;
            markResizeStarted();
          })
      );
      (MealService.getMealById as jest.Mock).mockResolvedValueOnce(
        createMockMeal({ id: 'meal-wait', photo_path: 'file:///docs/meal-wait.jpg' })
      );

      let idleResolved = false;
      const taskPromise = ensureMealThumbnail('meal-wait', 'file:///docs/meal-wait.jpg');
      const idlePromise = __waitForThumbnailQueueIdleForTest().then(() => {
        idleResolved = true;
      });

      await resizeStarted;
      expect(idleResolved).toBe(false);

      resolveResize({
        uri: 'file:///tmp/resized-wait.jpg',
        path: '/tmp/resized-wait.jpg',
        width: 320,
        height: 240,
      });

      await taskPromise;
      await idlePromise;
      expect(idleResolved).toBe(true);
    });

    test('stale task finishing after __clearThumbnailQueueForTest keeps global concurrency within limit', async () => {
      const resolvers: Array<
        (value: { uri: string; path: string; width: number; height: number }) => void
      > = [];
      let markStaleStarted!: () => void;
      const staleStarted = new Promise<void>(resolve => {
        markStaleStarted = resolve;
      });
      let currentActiveOverall = 0;
      let maxActiveOverall = 0;

      // First task (pre-clear) hangs until manually resolved after clear.
      (ImageResizer.createResizedImage as jest.Mock).mockImplementationOnce(
        () =>
          new Promise(resolve => {
            currentActiveOverall += 1;
            maxActiveOverall = Math.max(maxActiveOverall, currentActiveOverall);
            resolvers.push(value => {
              currentActiveOverall -= 1;
              resolve(value);
            });
            markStaleStarted();
          })
      );
      (MealService.getMealById as jest.Mock).mockResolvedValue(
        createMockMeal({ id: 'meal-stale', photo_path: 'file:///docs/meal-stale.jpg' })
      );

      const staleTask = ensureMealThumbnail('meal-stale', 'file:///docs/meal-stale.jpg');
      await staleStarted;

      // Clear while staleTask is still in flight.
      __clearThumbnailQueueForTest();

      // Idle wait must still wait for the stale in-flight task from the previous epoch.
      let idleAfterClearResolved = false;
      const idleAfterClear = __waitForThumbnailQueueIdleForTest().then(() => {
        idleAfterClearResolved = true;
      });
      await Promise.resolve();
      expect(idleAfterClearResolved).toBe(false);

      // Track total concurrency across BOTH pre-clear and post-clear tasks.
      (ImageResizer.createResizedImage as jest.Mock).mockImplementation(async (uri: string) => {
        currentActiveOverall += 1;
        maxActiveOverall = Math.max(maxActiveOverall, currentActiveOverall);
        await new Promise(resolve => setTimeout(resolve, 15));
        currentActiveOverall -= 1;
        return { uri: `${uri}.resized.jpg`, path: `${uri}.resized.jpg`, width: 320, height: 240 };
      });

      // Enqueue 4 post-clear tasks WHILE the stale task is still occupying 1 slot.
      (MealService.getMealById as jest.Mock).mockImplementation(async (id: string) =>
        createMockMeal({ id, photo_path: `file:///docs/${id}.jpg` })
      );
      const t1 = ensureMealThumbnail('m1', 'file:///docs/m1.jpg');
      const t2 = ensureMealThumbnail('m2', 'file:///docs/m2.jpg');
      const t3 = ensureMealThumbnail('m3', 'file:///docs/m3.jpg');
      const t4 = ensureMealThumbnail('m4', 'file:///docs/m4.jpg');
      await new Promise(resolve => setTimeout(resolve, 5));

      // Even with staleTask still active + 4 post-clear tasks queued, total concurrency must be <= 2.
      expect(maxActiveOverall).toBeLessThanOrEqual(MAX_CONCURRENT_THUMBNAILS);

      // Resolve stale task; freed slot must pump the remaining queued post-clear tasks.
      resolvers[0]({
        uri: 'file:///tmp/stale-resized.jpg',
        path: '/tmp/stale-resized.jpg',
        width: 320,
        height: 240,
      });
      await staleTask;

      await Promise.all([t1, t2, t3, t4]);
      await idleAfterClear;

      expect(idleAfterClearResolved).toBe(true);
      expect(maxActiveOverall).toBeLessThanOrEqual(MAX_CONCURRENT_THUMBNAILS);
    });
  });
});
