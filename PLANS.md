# PLANS

## Meta
- Purpose: 大きめ作業の短い実装方針を保存し、今後の開発 prompt を短くする。
- Audience: repo 保守者、AI エージェント、実装担当者。
- Update trigger: 大きめ作業の方針、制約、読み先、優先度が変わったとき。
- Related docs: [AGENTS.md](AGENTS.md), [TASKS.md](TASKS.md), [docs/engineering/context-map.md](docs/engineering/context-map.md), [docs/product/progress.md](docs/product/progress.md)

この file は AI エージェントが毎回読む固定ルールではありません。
該当する大きめ作業を実施するときだけ、対象 plan の `Read First` から読み始めます。

## AIメモ下書き生成の待ち時間短縮

### Goal
Review 画面で AI メモ下書きを要求してから表示までの体感待ち時間を短くし、manual save の邪魔をしない状態を維持する。

### Constraints
- 外部送信（任意 Gemini/Gemma）は default OFF を維持し、ローカル 3 モデル基盤のブロックや遅延の原因にしない。
- AI 入力補助は optional であり、推論中・失敗時でも manual save と手入力保護を妨げない。
- runtime unavailable や model unavailable をモック候補で隠さない。
- raw AI output や厚い runtime metadata を `meals` テーブルへ保存しない（分析用比較ログは独立 DB `DiningMemoryAiComparison.db` へ最小テキストのみ記録）。

### Suggested Steps
- 現在の比較 UI（経過秒表示・単独リトライ）、downsized image 共有、prewarm、および capture review 中に `ExpoCameraView` を不透明なバックドロップの背後でマウント維持する実装を確認する。
- 待ち時間の律速が image preparation、model load、inference、normalization のどこかを切り分ける。
- 既存 contract を変えずに、precheck、temporary file cleanup、provider call の小さな改善を行う。
- 失敗時も review 入力と保存導線が残ることを確認する。

### Read First
- [docs/architecture/tech-spec.md](docs/architecture/tech-spec.md)
- [docs/ux/screen-designs.md](docs/ux/screen-designs.md)
- `src/hooks/cameraCapture/useMultiModelCaptureAssist.ts`
- `src/ai/mealInputAssist/multiModelMealAssistRunner.ts`
- `src/ai/mealInputAssist/geminiFlashLiteProvider.ts`
- `tests/useMultiModelCaptureAssist.test.ts`

### Notes
- capture review 中の背面マウント維持＋不透明バックドロップ、prewarm、および共有 downsized image は実装済み。
- 実測方法は要確認。
- model / projector の配布や差し替え UI は別計画で扱う。

## AIメモ下書きの品質改善

### Goal
写真から notes に追記できるメモ下書きを、ユーザーが採用したくなる実用的な内容と表現に改善する。

### Constraints
- 下書きは自動確定しない。
- 既存入力を自動上書きしない。
- 保存する AI metadata は thin に保つ。
- MediaPipe の rich result や raw categories を DB に保存しない。
- `mealNames` / `cuisineTypes` は MediaPipe 静的画像パス（現行既定ランタイム）の正規化契約として扱い、tap-to-apply サジェストボタンによるユーザー明示反映を維持する。

### Suggested Steps
- 現在の provider / prompt / normalizer / policy / Camera UI の責務を確認する。
- メモ下書きの過剰な断定、長さ、見出し、タグ表現、notes 追記時の重複を小さく改善する。
- `noteDraft` の provider contract を維持する。
- 採用時 metadata が最小のままか確認する。

### Read First
- [docs/architecture/tech-spec.md](docs/architecture/tech-spec.md)
- [docs/ux/screen-designs.md](docs/ux/screen-designs.md)
- `src/ai/mealInputAssist/mediapipeStaticImageNormalizer.ts`
- `src/ai/mealInputAssist/mediapipeLabelMappings.ts`
- `src/ai/mealInputAssist/geminiFlashLiteProvider.ts`
- `src/hooks/cameraCapture/useMultiModelCaptureAssist.ts`
- `src/components/screens/camera/CaptureReview.tsx`
- `src/components/screens/camera/MultiModelAssistSection.tsx`
- `tests/CameraScreen.test.tsx`
- `tests/mealInputAssistNormalizer.test.ts`
- `tests/geminiFlashLiteProvider.test.ts`

### Notes
- 「面白さ」は要確認。まずは比較ログ（`scripts/analyze_ai_model_comparison_logs.py`）の傾向を踏まえ、実用性、過剰な断定の回避、採用しやすさを優先する。
- 外部 AI（任意 Gemini / Gemma）を扱う変更は local-first 方針と EXIF 除去・API キー隔離契約を維持する。

## 統計画面改善

### Goal
Stats 画面を、保存件数の確認だけでなく「振り返り」に使いやすい画面へ改善する。

### Constraints
- 既存の local DB を source of truth とする。
- 重い分析や cloud 前提にしない。
- loading / error / retry と、refresh failure 時に前回 summary を残す挙動を維持する。
- schema 変更が必要な場合は additive にし、domain doc を更新する。

### Suggested Steps
- 現在の Stats 表示、period、ranking、reflection text の実装済み範囲を確認する。
- calendar、曜日 / 時間帯 trend、photo highlights などから、追加する insight を 1 task につき少数に絞る。
- `MealService` の集計責務と screen 表示責務を分ける。
- focused tests を追加・更新する。

### Read First
- [docs/product/progress.md](docs/product/progress.md)
- [docs/ux/screen-designs.md](docs/ux/screen-designs.md)
- [docs/domain/database-design.md](docs/domain/database-design.md)
- `src/screens/StatsScreen/StatsScreen.tsx`
- `src/database/services/MealService.ts`
- `tests/StatsScreen.test.tsx`

### Notes
- period tabs、reflection text、balance bar、Top 3 ranking は実装済み。
- 高度な行動パターン分析や深い trend insight は未実装領域として扱う。

## 食事ラベルレビューHTML改善

### Goal
MediaPipe 教師データ作成に向けて、人手レビューしやすい HTML / export を改善する。

### Constraints
- アプリ本体 UX の再現を目的にしない。
- review と教師データ化に効く情報だけを残す。
- crop 画像や厚い中間 state を恒久保存しない。
- 出力契約を変える場合は、分析・比較 script と tests も合わせる。

### Suggested Steps
- 現在の review gallery の出力契約と candidate groups を確認する。
- 人手判断に必要な表示項目、CSV / JSON export、review flags を最小限で改善する。
- `analyze` / `compare` の期待 shape とずれないことを確認する。
- script tests を focused に実行する。

### Read First
- [docs/engineering/food-labeling-guidelines.md](docs/engineering/food-labeling-guidelines.md)
- [docs/engineering/mediapipe-labeling-workflow.md](docs/engineering/mediapipe-labeling-workflow.md)
- `scripts/build-review-gallery.py`
- `scripts/analyze-food-labels.py`
- `scripts/tests/test_build_review_gallery.py`
- `scripts/tests/test_analyze_food_labels.py`

### Notes
- 高機能な review UI へ広げすぎない。
- 教師データ化へ進む判断は frequency、review しやすさ、class set の見通しを基準にする。

## ローカルLLM / Ollama によるラベリング補助

### Goal
MediaPipe 用ラベル改善 loop を、local LLM / Ollama を使って bounded に回しやすくする。

### Constraints
- 1 cycle は 1 target、1 hypothesis、1 primary purpose に絞る。
- `src/` 配下のアプリ実装は原則変更しない。
- local executor は script / prompt / config / engineering docs の小さな仮説検証だけを担当する。
- stall が続く場合だけ cloud executor や manual review へ escalation する。

### Suggested Steps
- loop config、prompt template、state schema、compare result の現状を確認する。
- local executor の入力 / 出力 / changed_files / validation command 記録を確認する。
- dry run で prompt と target selection を検証する。
- state や generated runs は、必要な場合だけ明示的に更新する。

### Read First
- [docs/engineering/mediapipe-labeling-workflow.md](docs/engineering/mediapipe-labeling-workflow.md)
- [docs/engineering/food-labeling-guidelines.md](docs/engineering/food-labeling-guidelines.md)
- `scripts/mediapipe_labeling_loop.py`
- `scripts/mediapipe_labeling_common.py`
- `config/mediapipe_labeling_goals.json`
- `prompts/mediapipe_labeling_implementer.txt`

### Notes
- 既定 executor や model 候補は workflow doc を優先する。
- `state/mediapipe_labeling_runs/` は生成物なので、編集対象にするかはタスクごとに要確認。

## MediaPipe分類モデル同梱（完了 / Historical）

### Goal
MediaPipe static-image classifier の `.task` model を Android build で利用できる状態へ近づける。

### Constraints
- 当時の制約として model asset を repo commit しない manual local drop-in / hidden separate path 前提で開始された計画（現在は `mediapipe-static-image` が既定ランタイムかつ同梱自動シード＋リモート更新に接続済み）。
- UI へ渡す shape は既存 suggestion contract に正規化する。

### Suggested Steps
- Android asset path と native bridge の current assumptions を確認する。
- `.task` model の入手元、license、size、coarse label compatibility を確認する。
- 同梱する場合の build / CI / EAS への影響を整理する。
- Settings / runtime readiness へ接続するかは別 decision として分ける。

### Read First
- [docs/notes/ai-input-assist-mediapipe-static-image-groundwork.md](docs/notes/ai-input-assist-mediapipe-static-image-groundwork.md)
- [docs/architecture/tech-spec.md](docs/architecture/tech-spec.md)
- `android/app/src/main/assets/mediapipe/README.md`
- `android/app/src/main/java/com/tahosook/diningmemory/MediaPipeMealInputAssistModule.kt`
- `src/ai/mealInputAssist/mediapipeStaticImageProvider.ts`
- `tests/mealInputAssistRuntime.test.ts`

### Notes
- `android/app/src/main/assets/mediapipe/meal-input-assist.task` は期待 path だが、actual model は現在 repo に含めない。
- label set は JS normalizer と一致する必要がある。

## ランタイム動作安定化と過剰ループ・全件走査の解消（完了 / Historical）

### Goal
画面フォーカス時やユーザー入力時の二重フェッチ・過剰な再レンダリングループを解消し、データ件数増加時でも快適に動作するよう DB アクセスとリスト描画を最適化する。

### Constraints
- Local-first 原則および SQLite / InMemory 双方の互換性を維持する。
- 既存のテストスイートをすべてグリーンで維持する。
- UI/UX の振る舞い（デザイン・アニメーション・タップ可能領域）を変更せず、内部の実行効率のみを改善する。
- 外部送信や不要なデータ永続化は追加しない。

### Suggested Steps
- Phase 1: SearchScreen の二重検索抑止と最新 ID ガード、StatsScreen の期間変更時二重フェッチ抑止、photoStorage の上限安全ガードを実装。
- Phase 2: MealService の `getRecentMeals` / `updateMeal` / `softDeleteMeal` を直接 SQL 化し、RecordsScreen を SectionList に統合。
- Phase 3: useCameraCapture の BackHandler リスナー再登録をフォーカス時のみに局所化。
- focused tests を追加し、多重実行防止とフォールバック動作を検証する。

### Read First
- [docs/architecture/tech-spec.md](docs/architecture/tech-spec.md)
- [docs/domain/database-design.md](docs/domain/database-design.md)
- `src/screens/SearchScreen/SearchScreen.tsx`
- `src/screens/StatsScreen/StatsScreen.tsx`
- `src/database/services/MealService.ts`
- `src/screens/RecordsScreen/RecordsScreen.tsx`
- `src/hooks/cameraCapture/useCameraCapture.ts`
- `src/media/photoStorage.ts`

### Notes
- SearchScreen は初回 focus 時とユーザー入力時でデバウンス検索の発火を分離し、activeSearchIdRef で古いレスポンスの上書きを抑止。
- StatsScreen は selectedPeriodRef により期間切り替え時の多重フェッチを抑止。
- photoStorage はファイル名衝突探索を上限 100 回とし、超過時は一意なタイムスタンプ＋乱数サフィックスへフォールバック。
- MealService は native DB モード時に `WHERE is_deleted = 0 ORDER BY meal_datetime DESC LIMIT ?` 等の直接 SQL を発行。
- RecordsScreen は nested FlatList を SectionList に置き換えてリスト仮想化を回復。
- useCameraCapture は captureReviewRef で BackHandler の再登録を入力中から分離。

## MediaPipe 食事分類モデルの自律改善パイプライン（完了 / Historical）

### Goal
`zip2` データセット（48枚）を基盤に、人手によるアノテーション修正を介さず自律的（Human-free）にデータ拡張・自動再学習・定量評価・昇格判定を実行し、入力補助モデル（`meal-input-assist.task`）の Top-3 精度（現行 57.1%）と少数クラス Recall を改善する。

### Constraints
- アプリ本体の保存契約や DB スキーマ、UX コンポーネントを変更しない（MediaPipe は Android native hidden asset）。
- テストデータ（Golden Test Set: 7枚）は完全固定・不変とし、データ拡張や学習に漏洩（Leaking）させない。
- 回帰したモデル（Champion 基準未達）はデプロイせず、既存モデルを完全維持する（「変更しないことの成功定義」）。
- モデルサイズは 15MB 以下、評価環境推論レイテンシは 100ms 以下（評価ホストでの品質ゲートであり実機性能保証ではない）を維持する。

### Suggested Steps
- Phase 1: `scripts/augment-mediapipe-dataset.py` で少数クラス（揚げ物・炒め物等）を自動拡張（train のみ。Golden Test Set は完全保護）。
- Phase 2: `scripts/train-mediapipe-model.py` で MobileNetV2 転移学習（Challenger モデル生成）。
- Phase 3: `scripts/evaluate-mediapipe-model.py` で Golden Test Set に対する本番 Champion（必須実測、fallback 禁止）および Challenger の Top-1 / Top-3 精度および混同行列を実測評価。
- Phase 4: `scripts/run-autonomous-model-improvement.sh` の昇格ゲート（Golden Test サンプル数 == 7, Top-3 >= 5/7 (71.4%) かつ Top-1 >= 2/7 (28.6%)、少数クラス Top-3 正解数が Champion 実測値を厳密に上回ること、Champion 未評価時は REJECT_CHAMPION_NOT_EVALUATED、サイズ <= 15MB、評価ホスト遅延 <= 100ms）判定を経て、合格時のみ `android/app/src/main/assets/mediapipe/meal-input-assist.task` を安全にアトミック置換。

### Read First
- [docs/engineering/mediapipe-model-autonomous-improvement-plan.md](docs/engineering/mediapipe-model-autonomous-improvement-plan.md)
- [docs/engineering/mediapipe-labeling-workflow.md](docs/engineering/mediapipe-labeling-workflow.md)
- `scripts/run-autonomous-model-improvement.sh`
- `scripts/evaluate-mediapipe-model.py`
- `scripts/train-mediapipe-model.py`

## Historical Notes
- 以前の MVP completion plan、および上記 `（完了 / Historical）` マーク付きの計画はすでに実装・達成済みであり、current plan ではない。
- Search / Stats / Records の基本改善は現在の canonical docs と `src/` 実装を source of truth とする。

