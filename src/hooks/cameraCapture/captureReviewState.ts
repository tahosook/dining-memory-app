import type { CameraCapturedPicture } from 'expo-camera';
import type {
  CaptureReviewEditableField,
  CaptureReviewSource,
  CaptureReviewState,
} from '../../domain/ai/multiModelAssistTypes';

export type { CaptureReviewEditableField, CaptureReviewSource, CaptureReviewState };

export type ReviewablePhoto = Pick<CameraCapturedPicture, 'uri' | 'width' | 'height'>;

export function createCaptureReviewState(
  photo: ReviewablePhoto,
  source: CaptureReviewSource,
  capturedAtMs = Date.now()
): CaptureReviewState {
  return {
    source,
    photoUri: photo.uri,
    width: photo.width,
    height: photo.height,
    capturedAtMs,
    mealName: '',
    cuisineType: '',
    notes: '',
    locationName: '',
    isHomemade: false,
  };
}
