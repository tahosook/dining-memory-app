import ImageResizer from '@bam.tech/react-native-image-resizer';
import { getInfoAsync } from 'expo-file-system/legacy';
import { CAMERA_CONSTANTS } from '../constants/CameraConstants';
import { MealService } from '../database/services/MealService';
import type { Meal } from '../types/MealTypes';
import { persistThumbnailToStablePath } from './photoStorage';
import { cleanupTempFile } from './tempFiles';
import {
  clearInFlightThumbnailRegistry,
  getInFlightThumbnailPhotoPaths,
  registerInFlightThumbnailGeneration,
  unregisterInFlightThumbnailGeneration,
} from './thumbnailTaskRegistry';
import { sanitizeLogObject, sanitizeTextForLog, sanitizeUriForLog } from '../utils/logSanitizer';

export { getInFlightThumbnailPhotoPaths };

export const MAX_CONCURRENT_THUMBNAILS = 2;

export interface ThumbnailRequestOptions {
  photoPath?: string;
  onGenerated?: (mealId: string, thumbUri: string) => void;
}

export function getPhotoGenerationKey(mealId: string, photoPath: string): string {
  return `${mealId}:${photoPath}`;
}

type QueueTask = {
  generationKey: string;
  mealId: string;
  photoPath: string;
  run: () => Promise<string | null>;
  resolve: (value: string | null) => void;
};

const inFlightGenerationMap = new Map<string, Promise<string | null>>();
const inFlightMealMap = new Map<string, Promise<string | null>>();
const taskQueue: QueueTask[] = [];
const idleWaiters: Array<() => void> = [];
let activeTaskCount = 0;
let totalInFlightTaskCount = 0;
let totalInFlightMealLookups = 0;
let queueEpoch = 0;

function isQueueIdle(): boolean {
  return (
    taskQueue.length === 0 &&
    activeTaskCount === 0 &&
    totalInFlightTaskCount === 0 &&
    totalInFlightMealLookups === 0
  );
}

function notifyIfIdle(): void {
  if (!isQueueIdle() || idleWaiters.length === 0) {
    return;
  }
  const waiters = idleWaiters.splice(0, idleWaiters.length);
  for (const resolve of waiters) {
    resolve();
  }
}

function pumpQueue() {
  while (activeTaskCount < MAX_CONCURRENT_THUMBNAILS && taskQueue.length > 0) {
    const nextTask = taskQueue.shift();
    if (!nextTask) {
      break;
    }

    const taskEpoch = queueEpoch;
    activeTaskCount += 1;
    totalInFlightTaskCount += 1;
    nextTask
      .run()
      .then(nextTask.resolve)
      .catch(error => {
        console.warn(
          `Unexpected failure in thumbnail queue for generation ${sanitizeTextForLog(nextTask.generationKey)}:`,
          sanitizeLogObject(error)
        );
        nextTask.resolve(null);
      })
      .finally(() => {
        totalInFlightTaskCount -= 1;
        if (taskEpoch === queueEpoch) {
          activeTaskCount -= 1;
          inFlightGenerationMap.delete(nextTask.generationKey);
          unregisterInFlightThumbnailGeneration(nextTask.generationKey);
          pumpQueue();
        }
        notifyIfIdle();
      });
  }
}

function enqueueThumbnailTask(
  generationKey: string,
  mealId: string,
  photoPath: string,
  run: () => Promise<string | null>
): Promise<string | null> {
  return new Promise<string | null>(resolve => {
    taskQueue.push({ generationKey, mealId, photoPath, run, resolve });
    pumpQueue();
  });
}

async function processMealThumbnail(
  mealId: string,
  targetPhotoPath: string
): Promise<string | null> {
  try {
    const meal = await MealService.getMealById(mealId);
    if (!meal || meal.is_deleted || !meal.photo_path) {
      return null;
    }

    // 写真世代チェック: DBの現在の photo_path と対象世代が一致しない場合は処理不要 (stale)
    if (meal.photo_path !== targetPhotoPath) {
      return null;
    }

    // 既にサムネイルが存在し、ファイルが実在する場合はスキップ
    if (meal.photo_thumbnail_path) {
      try {
        const thumbInfo = await getInfoAsync(meal.photo_thumbnail_path);
        if (thumbInfo.exists) {
          return meal.photo_thumbnail_path;
        }
      } catch {
        // ファイル情報取得エラー時は再生成へ進む
      }
    }

    // オリジナル写真の実在確認
    try {
      const originalInfo = await getInfoAsync(targetPhotoPath);
      if (!originalInfo.exists) {
        console.warn(
          'Original photo does not exist for meal thumbnail generation:',
          sanitizeUriForLog(targetPhotoPath)
        );
        return null;
      }
    } catch {
      console.warn(
        'Failed to verify original photo for meal thumbnail generation:',
        sanitizeUriForLog(targetPhotoPath)
      );
      return null;
    }

    // サムネイル生成
    const resizedThumbnail = await ImageResizer.createResizedImage(
      targetPhotoPath,
      CAMERA_CONSTANTS.THUMBNAIL_PHOTO_MAX_WIDTH,
      CAMERA_CONSTANTS.THUMBNAIL_PHOTO_MAX_HEIGHT,
      'JPEG',
      CAMERA_CONSTANTS.THUMBNAIL_PHOTO_QUALITY_PERCENT,
      0,
      undefined,
      true,
      {
        mode: 'contain',
        onlyScaleDown: true,
      }
    );

    let stableThumbnailUri: string;
    try {
      stableThumbnailUri = await persistThumbnailToStablePath(
        resizedThumbnail.uri,
        targetPhotoPath
      );
    } finally {
      if (resizedThumbnail.uri !== targetPhotoPath) {
        await cleanupTempFile(resizedThumbnail.uri);
      }
    }

    // Stale Update 防止: photo_path が対象世代と一致する場合のみ原子的に DB を更新
    let updated = false;
    try {
      updated = await MealService.updateMealThumbnail(mealId, stableThumbnailUri, targetPhotoPath);
    } catch (dbError) {
      console.warn('Failed to update meal thumbnail in DB:', sanitizeLogObject(dbError));
      await cleanupTempFile(stableThumbnailUri);
      return null;
    }

    if (!updated) {
      // 写真が差し替えられたか、Mealが削除されたため stale result として破棄
      await cleanupTempFile(stableThumbnailUri);
      return null;
    }

    return stableThumbnailUri;
  } catch (error) {
    console.warn('Meal thumbnail generation failed:', sanitizeLogObject(error));
    return null;
  }
}

/**
 * 食事サムネイルの生成タスクをキューイングする。
 *
 * @param mealId 食事ID
 * @param targetPhotoPath 写真世代のパス。指定時は `mealId:targetPhotoPath` で即座に世代キューへ登録する。
 *                        省略時は DB から最新の photo_path を取得して該当世代へ委譲する（互換用）。
 */
export function ensureMealThumbnail(
  mealId: string,
  targetPhotoPath?: string
): Promise<string | null> {
  if (targetPhotoPath) {
    const generationKey = getPhotoGenerationKey(mealId, targetPhotoPath);
    const inFlight = inFlightGenerationMap.get(generationKey);
    if (inFlight) {
      return inFlight;
    }

    registerInFlightThumbnailGeneration(generationKey, targetPhotoPath);
    const promise = enqueueThumbnailTask(generationKey, mealId, targetPhotoPath, () =>
      processMealThumbnail(mealId, targetPhotoPath)
    );
    inFlightGenerationMap.set(generationKey, promise);
    return promise;
  }

  // targetPhotoPath が明示されていない場合は mealId 単位で非同期解決
  const inFlightMeal = inFlightMealMap.get(mealId);
  if (inFlightMeal) {
    return inFlightMeal;
  }

  const callEpoch = queueEpoch;
  totalInFlightMealLookups += 1;
  const promise = (async () => {
    try {
      const meal = await MealService.getMealById(mealId);
      if (callEpoch !== queueEpoch || !meal || meal.is_deleted || !meal.photo_path) {
        return null;
      }
      return await ensureMealThumbnail(mealId, meal.photo_path);
    } finally {
      totalInFlightMealLookups -= 1;
      if (callEpoch === queueEpoch) {
        inFlightMealMap.delete(mealId);
      }
      notifyIfIdle();
    }
  })();

  inFlightMealMap.set(mealId, promise);
  return promise;
}

export function requestMealThumbnail(mealId: string, options?: ThumbnailRequestOptions): void;
export function requestMealThumbnail(
  mealId: string,
  photoPath: string,
  options?: ThumbnailRequestOptions
): void;
export function requestMealThumbnail(
  mealId: string,
  photoPathOrOptions?: string | ThumbnailRequestOptions,
  maybeOptions?: ThumbnailRequestOptions
): void {
  const photoPath =
    typeof photoPathOrOptions === 'string' ? photoPathOrOptions : photoPathOrOptions?.photoPath;
  const options = typeof photoPathOrOptions === 'object' ? photoPathOrOptions : maybeOptions;

  void ensureMealThumbnail(mealId, photoPath)
    .then(thumbUri => {
      if (thumbUri && options?.onGenerated) {
        options.onGenerated(mealId, thumbUri);
      }
    })
    .catch(error => {
      console.warn(
        `Background thumbnail request failed for meal ${mealId}:`,
        sanitizeLogObject(error)
      );
    });
}

// Practical implementation choice for batching getInfoAsync calls during bulk thumbnail
// inspection. This bounds concurrent file system calls to avoid bridge congestion and memory
// pressure in React Native Expo, without starving execution.
// Note: CONCURRENCY_LIMIT (25) is distinct from MAX_CONCURRENT_THUMBNAILS (2), which limits
// active thumbnail generation tasks in the queue.
export const CONCURRENCY_LIMIT = 25;
export const THUMBNAIL_CHECK_CHUNK_SIZE = CONCURRENCY_LIMIT;

export function requestMealThumbnails(
  meals: Pick<Meal, 'id' | 'photo_path' | 'photo_thumbnail_path'>[],
  options?: ThumbnailRequestOptions
): Promise<void> {
  return (async () => {
    const candidateMeals: (Pick<Meal, 'id' | 'photo_path' | 'photo_thumbnail_path'> | null)[] = [];

    for (let i = 0; i < meals.length; i += CONCURRENCY_LIMIT) {
      const chunk = meals.slice(i, i + CONCURRENCY_LIMIT);
      const results = await Promise.allSettled(
        chunk.map(async meal => {
          if (!meal.photo_path) {
            return null;
          }

          if (!meal.photo_thumbnail_path) {
            return meal;
          }

          try {
            const info = await getInfoAsync(meal.photo_thumbnail_path);
            if (!info.exists) {
              return meal;
            }
          } catch {
            return meal;
          }

          return null;
        })
      );

      for (let j = 0; j < results.length; j++) {
        const result = results[j];
        if (result.status === 'fulfilled') {
          candidateMeals.push(result.value);
        } else {
          console.warn(
            'Failed to inspect meal for thumbnail backfill in chunk:',
            sanitizeLogObject(result.reason)
          );
          // Fail-safe: treat inspection failure as requiring backfill so generation queue can attempt repair
          candidateMeals.push(chunk[j]);
        }
      }
    }

    for (const meal of candidateMeals) {
      if (meal) {
        requestMealThumbnail(meal.id, meal.photo_path, options);
      }
    }
  })().catch(error => {
    console.warn('Failed to inspect meals for thumbnail backfill:', sanitizeLogObject(error));
  });
}

export function __waitForThumbnailQueueIdleForTest(): Promise<void> {
  if (isQueueIdle()) {
    return Promise.resolve();
  }
  return new Promise<void>(resolve => {
    idleWaiters.push(resolve);
  });
}

export function __clearThumbnailQueueForTest(): void {
  queueEpoch += 1;
  const droppedTasks = taskQueue.splice(0, taskQueue.length);
  for (const task of droppedTasks) {
    task.resolve(null);
  }
  inFlightGenerationMap.clear();
  inFlightMealMap.clear();
  clearInFlightThumbnailRegistry();
  activeTaskCount = 0;
  notifyIfIdle();
}
