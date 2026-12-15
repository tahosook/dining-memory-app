import React from 'react';
import { CameraView } from '../../components/screens/camera';
import { buildMultiModelAssistUiProps } from '../../components/screens/camera/MultiModelAssistSection';
import {
  useCameraCapture,
  useCameraPermission,
  useMultiModelCaptureAssist,
} from '../../hooks/cameraCapture';

/**
 * カメラ画面コンテナコンポーネント
 * 4層クリーンアーキテクチャのPresentational層との接続役
 *
 * 役割：
 * - Application層 (Hooks) を使用してビジネスロジックを取得
 * - Presentational層 (UIコンポーネント) にデータを渡す
 * - コンテナ自身は何も管理しない（ロジック0原則）
 */
const CameraScreenContainer: React.FC = () => {
  // Application層のHooksから全てのロジックを取得
  const cameraPermissionState = useCameraPermission();
  const {
    takingPhoto,
    pickingPhotoFromLibrary,
    savingCapture,
    facing,
    cameraRef,
    takePicture,
    addPhotoFromLibrary,
    flipCamera,
    closeCamera,
    captureReview,
    onCaptureReviewChange,
    onCaptureReviewCancel,
    onCaptureReviewSave,
  } = useCameraCapture(cameraPermissionState.permission);
  const multiModelAssist = useMultiModelCaptureAssist({
    captureReview,
    onCaptureReviewChange,
  });
  const prewarmMealInputAssist = multiModelAssist.prewarm;

  React.useEffect(() => {
    if (!cameraPermissionState.permission?.granted || captureReview || takingPhoto) {
      return undefined;
    }

    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let idleHandle: number | null = null;

    const schedulePrewarm = () => {
      timeout = setTimeout(() => {
        if (!cancelled) {
          prewarmMealInputAssist();
        }
      }, 1500);
    };

    if (typeof requestIdleCallback === 'function') {
      idleHandle = requestIdleCallback(schedulePrewarm);
    } else {
      schedulePrewarm();
    }

    return () => {
      cancelled = true;
      if (timeout) {
        clearTimeout(timeout);
      }
      if (idleHandle !== null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleHandle);
      }
    };
  }, [
    cameraPermissionState.permission?.granted,
    captureReview,
    prewarmMealInputAssist,
    takingPhoto,
  ]);

  const { abortGemini, appliedMetadata, comparisonSnapshot } = multiModelAssist;

  const handleCaptureReviewSave = React.useCallback(() => {
    abortGemini?.();
    return onCaptureReviewSave({
      aiMetadata: appliedMetadata,
      ...(comparisonSnapshot ? { comparisonSnapshot } : {}),
    });
  }, [abortGemini, appliedMetadata, comparisonSnapshot, onCaptureReviewSave]);

  const handleCaptureReviewCancel = React.useCallback(() => {
    abortGemini?.();
    onCaptureReviewCancel();
  }, [abortGemini, onCaptureReviewCancel]);

  const aiAssist = React.useMemo(
    () =>
      buildMultiModelAssistUiProps({
        availability: multiModelAssist.availability,
        ...(multiModelAssist.geminiEnabled !== undefined
          ? { geminiEnabled: multiModelAssist.geminiEnabled }
          : {}),
        ...(multiModelAssist.geminiModelId !== undefined
          ? { geminiModelId: multiModelAssist.geminiModelId }
          : {}),
        isRunning: multiModelAssist.isRunning,
        predictions: multiModelAssist.predictions,
        selection: multiModelAssist.selection,
        noteDraftSkippedManual: multiModelAssist.noteDraftSkippedManual,
        noteDraftManualAppended: multiModelAssist.noteDraftManualAppended,
        onRetry: multiModelAssist.retry,
        onRetryGemini: multiModelAssist.retryGemini,
        onAdoptModel: multiModelAssist.adoptModel,
        onSelectNone: multiModelAssist.selectNone,
        onSelectMealNameChip: multiModelAssist.selectMealNameChip,
        onSelectCuisineChip: multiModelAssist.selectCuisineChip,
        onAppendSkippedNoteDraft: multiModelAssist.appendSkippedNoteDraft,
      }),
    [
      multiModelAssist.availability,
      multiModelAssist.geminiEnabled,
      multiModelAssist.geminiModelId,
      multiModelAssist.isRunning,
      multiModelAssist.predictions,
      multiModelAssist.selection,
      multiModelAssist.noteDraftSkippedManual,
      multiModelAssist.noteDraftManualAppended,
      multiModelAssist.retry,
      multiModelAssist.retryGemini,
      multiModelAssist.adoptModel,
      multiModelAssist.selectNone,
      multiModelAssist.selectMealNameChip,
      multiModelAssist.selectCuisineChip,
      multiModelAssist.appendSkippedNoteDraft,
    ]
  );

  // Presentational層にデータを渡すのみ
  return (
    <CameraView
      takingPhoto={takingPhoto}
      pickingPhotoFromLibrary={pickingPhotoFromLibrary}
      savingCapture={savingCapture}
      facing={facing}
      cameraPermission={cameraPermissionState.permission}
      permissionUiState={cameraPermissionState.uiState}
      cameraRef={cameraRef}
      captureReview={captureReview}
      aiAssist={aiAssist}
      onTakePicture={takePicture}
      onAddPhotoFromLibrary={addPhotoFromLibrary}
      onFlipCamera={flipCamera}
      onClose={closeCamera}
      onRequestPermission={cameraPermissionState.requestPermissions}
      onOpenSettings={cameraPermissionState.openAppSettings}
      onCaptureReviewChange={onCaptureReviewChange}
      onCaptureReviewCancel={handleCaptureReviewCancel}
      onCaptureReviewSave={handleCaptureReviewSave}
    />
  );
};

export default CameraScreenContainer;
