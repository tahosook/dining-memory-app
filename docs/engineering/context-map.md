# Context Map

## Meta
- Purpose: task ごとに読むべき最小 context を選ぶための入口を定義する。
- Audience: AI エージェント、repo 保守者、実装担当者。
- Update trigger: 読むべき canonical docs、主要 source path、作業分類、AI / MediaPipe 方針が変わったとき。
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/engineering/development-workflow.md](development-workflow.md), [docs/engineering/food-labeling-guidelines.md](food-labeling-guidelines.md)

## Summary
- この repo では、毎回すべての docs や code を読まない。
- まずこの context map を読み、今回のタスクに必要な docs / source / tests だけ読む。
- `TASKS.md` と `PLANS.md` は毎回読む対象ではない。作業候補や大きめ計画を扱うときだけ参照する。
- 判断に迷う場合は、historical notes より current source of truth の canonical docs と `src/` を優先する。

## Always Read
- [AGENTS.md](../../AGENTS.md)
- この file
- User prompt で明示された file
- 変更予定箇所の近い source / tests

必要になったときだけ読む:
- setup / scripts: [README.md](../../README.md)
- docs 全体の入口: [docs/index.md](../index.md)
- 作業候補: [TASKS.md](../../TASKS.md)
- 大きめ作業の計画: [PLANS.md](../../PLANS.md)

## Task Entry Points
### Product / Progress
- Read first: [docs/product/overview.md](../product/overview.md), [docs/product/progress.md](../product/progress.md)
- Then: task に関係する UX / architecture / source

### Architecture / Runtime
- Read first: [docs/architecture/tech-spec.md](../architecture/tech-spec.md)
- Common source: `src/ai/`, `src/hooks/`, `src/domain/`, `src/media/`, `src/database/services/`, `src/navigation/`
- Also read: [docs/domain/database-design.md](../domain/database-design.md) when storage or schema changes

### UI / Screen Improvements
- Read first: [docs/ux/screen-designs.md](../ux/screen-designs.md), [docs/ux/user-flows.md](../ux/user-flows.md)
- Common source: `src/screens/`, `src/components/`, `src/components/screens/SettingsScreen/`, `src/components/screens/camera/`, `src/components/screens/mealDetail/`, `src/hooks/settings/`, `src/hooks/mealDetail/`, `src/navigation/RootNavigator.tsx`
- Common tests: `tests/*Screen*.test.tsx`, focused hook/service tests when behavior crosses layers

### Camera / Save / EXIF / GPS / File Paths
- Read first: [docs/architecture/tech-spec.md](../architecture/tech-spec.md), [docs/domain/database-design.md](../domain/database-design.md), [docs/ux/user-flows.md](../ux/user-flows.md)
- Common source: `src/hooks/cameraCapture/`, `src/components/screens/camera/`, `src/media/`, `src/utils/mealPhotoRotation.ts`, `src/utils/mealImage.ts`, `src/database/services/MealService.ts`
- Common tests: `tests/useCameraCapture.test.ts`, `tests/CameraScreen.test.tsx`, `tests/CameraView.test.tsx`, `tests/photoStorage.test.ts`, `tests/photoExif.test.ts`, `tests/mealPhotoRotation.test.ts`

### Records / Search / X Share
- Read first: [docs/ux/screen-designs.md](../ux/screen-designs.md), [docs/ux/user-flows.md](../ux/user-flows.md), [docs/domain/database-design.md](../domain/database-design.md)
- Common source: `src/navigation/RootNavigator.tsx`, `src/navigation/types.ts`, `src/screens/RecordsScreen/`, `src/screens/SearchScreen/`, `src/hooks/mealDetail/`, `src/components/screens/mealDetail/`, `src/components/common/MealEditModal.tsx`, `src/database/services/MealService.ts`, `src/domain/meals/`
- Common tests: `tests/RecordsScreen.test.tsx`, `tests/MealDetailScreen.test.tsx`, `tests/SearchScreen.test.tsx`, `tests/MealService.test.ts`

### Stats
- Read first: [docs/product/progress.md](../product/progress.md), [docs/ux/screen-designs.md](../ux/screen-designs.md)
- Common source: `src/screens/StatsScreen/StatsScreen.tsx`, `src/database/services/MealService.ts`, `src/domain/meals/statistics.ts`
- Common tests: `tests/StatsScreen.test.tsx`, `tests/MealService.test.ts`

### AI Input Assist
- Read first: [docs/architecture/tech-spec.md](../architecture/tech-spec.md), [docs/ux/screen-designs.md](../ux/screen-designs.md), [docs/domain/database-design.md](../domain/database-design.md)
- Common source (Current 3+1 comparison production path):
  - `src/hooks/cameraCapture/useMultiModelCaptureAssist.ts` (capture 自動実行 / edit 手動実行の本体フック)
  - `src/components/common/MultiModelAssistSection.tsx` (3+1 モデル比較 UI / 経過秒 / Gemini 単独再試行)
  - `src/ai/mealInputAssist/multiModelMealAssistRunner.ts` (ローカル 3 モデル一括実行＋任意 Gemini 並行実行)
  - `src/ai/mealInputAssist/mediapipeStaticImageProvider.ts`, `src/ai/mealInputAssist/mediapipeStaticImageNormalizer.ts`, `src/ai/mealInputAssist/mediapipeLabelMappings.ts`, `src/ai/mealInputAssist/modelConfig.ts`
  - `src/ai/mealInputAssist/geminiFlashLiteProvider.ts`, `src/ai/mealInputAssist/geminiConfig.ts`
  - `src/database/services/geminiAssistConfigStore.ts` (`DiningMemoryGeminiConfig.db`), `src/database/services/aiComparisonLogRepository.ts` (`DiningMemoryAiComparison.db`)
  - `src/domain/ai/aiComparisonOutcome.ts`, `src/domain/ai/multiModelAssistTypes.ts`, `src/domain/ai/multiModelDraftState.ts`, `src/domain/ai/comparisonModelIds.ts`, `src/domain/ai/mediapipeModelIds.ts`, `src/utils/logSanitizer.ts`
  - `src/screens/SettingsScreen/SettingsScreen.tsx`, `src/hooks/settings/useSettingsAiInputAssist.ts`, `src/hooks/settings/useSettingsGeminiAssist.ts`, `src/hooks/settings/useSettingsAiComparisonLogs.ts`, `src/components/screens/SettingsScreen/AiInputAssistSection.tsx`, `src/components/screens/SettingsScreen/GeminiModelSelector.tsx`
  - `scripts/analyze_ai_model_comparison_logs.py` (比較ログ JSONL 集計 CLI)
  - `src/ai/mealInputAssist/installer/` (MediaPipe モデル配布・クリーンアップ管理)
- Common tests: `tests/useMultiModelCaptureAssist.test.ts`, `tests/useMultiModelCaptureAssist.gemini.test.ts`, `tests/multiModelDraftState.test.ts`, `tests/multiModelMealAssistRunner.test.ts`, `tests/geminiFlashLiteProvider.test.ts`, `tests/geminiAssistConfigStore.test.ts`, `tests/aiComparisonLogRepository.test.ts`, `tests/aiComparisonOutcome.test.ts`, `tests/mealInputAssistRuntime.test.ts`, `tests/mealInputAssistNormalizer.test.ts`, `tests/mealInputAssistModelInstaller.test.ts`, `tests/SettingsScreen.test.tsx`, `tests/SettingsScreen.aiAndUpdates.test.tsx`, `tests/useMealDetailEdit.test.ts`, `scripts/tests/test_analyze_ai_model_comparison_logs.py`
- Preserve: AI is optional, never blocks manual save, local 3-model baseline (`mediapipe-static-image`) runs auto on capture review and on-demand in detail edit modal, optional cloud Gemini candidate is strictly opt-in (EXIF-stripped downsized photo only), and user-edited / existing fields are protected from automatic overwrite.

### Food Labeling / Classification / MediaPipe
- Overview & Entry Point: [docs/engineering/mediapipe-overview.md](mediapipe-overview.md) (全体像・正本リンク・Runbook はまずここを参照)
- Script Catalog: [scripts/README.md](../../scripts/README.md) (スクリプトの入出力・対応テスト一覧)
- Task-specific entry points:
  - **App Inference & UI**: `mediapipe-overview.md`, `src/ai/mealInputAssist/mediapipe*`, `android/app/src/main/java/com/tahosook/diningmemory/MediaPipeMealInputAssist*`
  - **Model Training & Promotion Gate**: `mediapipe-overview.md`, `scripts/train-mediapipe-model.py`, `scripts/evaluate-mediapipe-model.py`, `scripts/run-autonomous-model-improvement.sh`
  - **Dataset Recovery & Archiving**: `mediapipe-overview.md`, [docs/engineering/mediapipe-dataset-recovery.md](mediapipe-dataset-recovery.md)
  - **Dataset Audit & Adoption Registry**: `mediapipe-overview.md`, [docs/engineering/mediapipe-gemini-audit-spec.md](mediapipe-gemini-audit-spec.md), `scripts/*audit*.py`, `scripts/*eligible*.py`
  - **Golden Test Benchmarking**: `mediapipe-overview.md`, [docs/engineering/golden-test-set-v2-specification.md](golden-test-set-v2-specification.md), `scripts/verify-golden-dataset-v2.py`
  - **Exploration & Labeling Loop (Historical/Auxiliary)**: [docs/engineering/food-labeling-guidelines.md](food-labeling-guidelines.md), [docs/engineering/mediapipe-labeling-workflow.md](mediapipe-labeling-workflow.md), `scripts/explore-food-labels.py`, `scripts/analyze-food-labels.py`
- Reading boundaries:
  - `docs/deprecated/` と `docs/working/` は既定で `grep` 探索から除外する。
  - `state/` 配下の全件走査（`find state/` や `grep -r state/`）は禁止。必要な場合はマニフェストファイルや README から対象ファイルを特定してピンポイントで参照する。
  - 完了済み Issue（`docs/issues/issue-17`〜`22` 等）は初期調査では一律に読まない。仕様決定の経緯や未解決事項を深掘りする場合に限定して該当 Issue を参照する。
  - このファイル自体にはステータス数値を書かず、案内に徹する。
- Common tests: `npm run test:python:fast`, `npm test -- --testPathPattern=mealInputAssist`
- Preserve: MediaPipe static-image path (`mediapipe-static-image`) is the current default runtime.

### Local LLM / Ollama / Batch Labeling
- Read first: [docs/engineering/mediapipe-labeling-workflow.md](mediapipe-labeling-workflow.md), [docs/notes/local-ai-provider-spike.md](../notes/local-ai-provider-spike.md)
- Common source: `scripts/mediapipe_labeling_loop.py`, `scripts/mediapipe_labeling_common.py`, `config/mediapipe_labeling_goals.json`, `prompts/mediapipe_labeling_implementer.txt`
- Generated / state files: `state/mediapipe_labeling_state.json`, `state/mediapipe_labeling_runs/`
- Reading boundaries: `state/` 配下の全件走査は行わず、対象の run や state ファイルのみを参照する。タスクで明示されない限り generated state は編集しない。

### Expo / Android / Build / OTA Update
- Read first: [README.md](../../README.md), [docs/architecture/tech-spec.md](../architecture/tech-spec.md), [docs/engineering/release-keystore-guidelines.md](release-keystore-guidelines.md), [docs/engineering/eas-update-guidelines.md](eas-update-guidelines.md)
- Common files: `app.json`, `app.config.js`, `eas.json`, `fingerprint.config.js`, `metro.config.js`, `babel.config.js`, `android/app/build.gradle`, `scripts/verify-ota-compatibility.sh`, `scripts/lib/check-native-changes.cjs`, `scripts/lib/mediapipe-fingerprint-source.cjs`, `scripts/lib/resolve-android-fingerprint.cjs`, `scripts/build-android-release.sh`, `.github/workflows/ci.yml`
- Common tests: `tests/verifyOtaCompatibility.test.ts`, `tests/buildAndroidRelease.test.ts`, `tests/appConfig.test.ts`
- If dependency or runtime assumptions change, also read `package.json`, `package-lock.json`, [docs/engineering/development-workflow.md](development-workflow.md), and [docs/engineering/dependency-policy.md](dependency-policy.md)

### Tests / CI / Quality
- Read first: [docs/engineering/development-workflow.md](development-workflow.md), [docs/engineering/verification-checklist.md](verification-checklist.md), [docs/engineering/coding-standards.md](coding-standards.md), [docs/engineering/dependency-policy.md](dependency-policy.md)
- GitHub security settings: [docs/engineering/github-security-settings.md](github-security-settings.md)
- Common files: `package.json`, `jest.config.js`, `jest.setup.js`, `eslint.config.js`, `.github/workflows/ci.yml`, `.github/workflows/expo-doctor.yml`, `.github/workflows/sync-github-status.yml`, `.github/dependabot.yml`, `scripts/generate_github_status.py`, `tests/`, `scripts/tests/`
- Use the narrowest useful check first, then broader gates for meaningful code changes.

### Docs-only Changes
- Read first: target doc, [docs/index.md](../index.md), [README.md](../../README.md) when adding or renaming canonical docs.
- Keep one responsibility per doc.
- Prefer links over duplication.
- Use Japanese for project-facing docs unless English is clearer for code or external APIs.

## Doc Sync Targets
When source changes, check the smallest matching canonical docs before finishing.

- `src/ai/mealInputAssist/`, `src/ai/mealInputAssist/installer/`, `src/domain/ai/`, `src/hooks/cameraCapture/useMultiModelCaptureAssist.ts`, `src/components/common/MultiModelAssistSection.tsx`, `src/database/services/geminiAssistConfigStore.ts`, `src/database/services/aiComparisonLogRepository.ts`, `src/screens/SettingsScreen/`, `src/hooks/settings/`, `src/components/screens/SettingsScreen/`: [docs/architecture/tech-spec.md](../architecture/tech-spec.md), [docs/ux/screen-designs.md](../ux/screen-designs.md), [docs/ux/user-flows.md](../ux/user-flows.md), [docs/domain/database-design.md](../domain/database-design.md), [docs/product/progress.md](../product/progress.md)
- `src/hooks/cameraCapture/`, `src/components/screens/camera/`, `src/media/`, `src/utils/mealPhotoRotation.ts`, `src/utils/mealImage.ts`: [docs/architecture/tech-spec.md](../architecture/tech-spec.md), [docs/domain/database-design.md](../domain/database-design.md), [docs/ux/user-flows.md](../ux/user-flows.md)
- `src/navigation/RootNavigator.tsx`, `src/navigation/types.ts`, `src/screens/RecordsScreen/`, `src/screens/SearchScreen/`, `src/hooks/mealDetail/`, `src/components/screens/mealDetail/`, `src/components/common/MealEditModal.tsx`: [docs/ux/screen-designs.md](../ux/screen-designs.md), [docs/ux/user-flows.md](../ux/user-flows.md), [docs/domain/database-design.md](../domain/database-design.md), [docs/product/progress.md](../product/progress.md)
- `src/screens/StatsScreen/`, stats aggregation in `src/database/services/MealService.ts`: [docs/product/progress.md](../product/progress.md), [docs/ux/screen-designs.md](../ux/screen-designs.md), [docs/domain/database-design.md](../domain/database-design.md)
- `src/database/services/`, `src/domain/meals/`, schema or persistence contracts: [docs/domain/database-design.md](../domain/database-design.md), [docs/architecture/tech-spec.md](../architecture/tech-spec.md)
- `scripts/*.py`, `scripts/*.sh`, `config/mediapipe_labeling_goals.json`, `prompts/mediapipe_labeling_implementer.txt`: [docs/engineering/mediapipe-overview.md](mediapipe-overview.md), [scripts/README.md](../../scripts/README.md), [docs/engineering/food-labeling-guidelines.md](food-labeling-guidelines.md), [docs/engineering/golden-test-set-v2-specification.md](golden-test-set-v2-specification.md)
- `app.json`, `app.config.js`, `eas.json`, `fingerprint.config.js`, `.github/workflows/ci.yml`, `.github/workflows/expo-doctor.yml`, `.github/workflows/sync-github-status.yml`, `.github/dependabot.yml`, `scripts/lib/check-native-changes.cjs`, `scripts/lib/resolve-android-fingerprint.cjs`, `scripts/verify-ota-compatibility.sh`, `scripts/generate_github_status.py`, `android/app/build.gradle`, dependency or runtime files: [README.md](../../README.md), [docs/architecture/tech-spec.md](../architecture/tech-spec.md), [docs/engineering/development-workflow.md](development-workflow.md), [docs/engineering/verification-checklist.md](verification-checklist.md), [docs/engineering/dependency-policy.md](dependency-policy.md), [docs/engineering/eas-update-guidelines.md](eas-update-guidelines.md), [docs/engineering/github-security-settings.md](github-security-settings.md), [docs/engineering/release-keystore-guidelines.md](release-keystore-guidelines.md)

Run `npm run check:docs` when a change touches current behavior docs, AI input assist, MediaPipe, storage, runtime, or UX descriptions.
