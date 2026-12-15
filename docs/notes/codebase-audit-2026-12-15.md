# Codebase Audit Report (2026-12-15)

## Meta
- **Status**: Point-in-time audit report (調査・監査レポートのみ。本ドキュメント追加 PR では実装変更を行わない)
- **Target revision**: `main` @ `36d4c69` (`chore(ota): classify lockfile diffs per package in OTA and CI native gates (#359)`)
- **Audit date**: 2026-12-15
- **Baseline**: 前回監査（2026-11-26〜27 / PR #322〜#330 完了時点）以降の増分（PR #331〜#359: 63 files changed, +10,860 / -1,476 lines）を含むコードベース全体
- **Scope**: 1. リファクタリング対象 / 2. ドキュメントドリフト / 3. AI開発コストの削減（`state/`・`docs/deprecated/` は原則除外し、必要最小限の統計のみ計測）
- **Related docs**: [AGENTS.md](../../AGENTS.md), [docs/engineering/context-map.md](../engineering/context-map.md), [docs/index.md](../index.md)

---

## 1. エグゼクティブサマリー

### 全体所見
前回監査の対応（PR #322〜#330）で確立した基盤は健全に維持されている。`src/` 内の循環依存は **0件** を保っており、`MealService` / `BackupService` のドメイン抽出、OTA ネイティブ互換性ゲート（PR #359）も堅牢に機能している。

一方で、PR #340〜#359 の短期間に「3モデル比較 → 比較ログ・分析 CLI → 編集画面統合・upsert → Gemini 任意4モデル目・モデル選択・リトライ・経過秒・`noteDraft` 全候補統一」が積み上がった結果、以下の **4つの構造的ボトルネック** が発生している。

1. **旧単一モデル経路の完全死蔵（~1,390行＋テスト ~1,060行）と新経路の肥大化・レイヤー逆流**:
   - 本番から一切呼ばれない `useMealInputAssist.ts` (553行) / `MealInputAssistSection.tsx` (575行) 等が残存し、初見 AI の探索ノイズと誤編集リスクを生んでいる。
   - 現行主力フック `useMultiModelCaptureAssist.ts` が **1,056行**（`useState` 12 / `useRef` 22）まで肥大化し、`domain/ai`・`database`・`components/common` に **新規レイヤー違反 7件** が混入した。
2. **運用事故・誤設計に直結するドキュメントドリフト**:
   - [docs/engineering/eas-update-guidelines.md](../engineering/eas-update-guidelines.md) に **実コードと異なる Expo Project UUID** が記載されている。
   - AI が毎タスク必ず読む [docs/engineering/context-map.md](../engineering/context-map.md) が削除済みテストファイルを参照し、直近20 PR で新設された主力モジュール 10 件超を欠落している。
   - [AGENTS.md](../../AGENTS.md) に既にデフォルト昇格済みの MediaPipe が実験的プロトタイプ例として残り、[docs/engineering/development-workflow.md](../engineering/development-workflow.md) 等に旧エージェント名（`Argon` / `Gemini 3.8 Flash High`）が残留している。
3. **AI 開発・検証コストの過剰支出**:
   - [.github/workflows/ci.yml](../../.github/workflows/ci.yml) に `concurrency`・`edited`/`labeled` フィルタ・docs-only 経路がなく、PR 本文 1 文字の編集でも `npm ci` ×2・Jest 817件・Python 340件（実測 17.2s）・`expo-doctor` が全実行される。
   - 直近 20 PR の 40%（8/20 PR）が集中した 4 ファイル合計が **4,247行** に達しており、軽微な調整でも大量コンテキスト消費が発生している。
4. **「やらなくてよい」領域の明確化**:
   - 見た目の行数が大きくても、責務が明確で変更頻度が低いファイル（`BackupService.ts`, `MealService.ts`, `geminiFlashLiteProvider.ts`, `check-native-changes.cjs`, オフライン ML Python 群、`MealService.test.ts` 等）は分割・削除によるリターンが低く、**現状維持が最適**と判断した。

### 選別基準
| 区分 | 基準 | 対応方針 |
|---|---|---|
| **High** | 実運用事故・誤設計・高頻度変更時の継続的コスト増に直結する明確な問題 | 優先対応を推奨（最小 PR 単位で計画） |
| **Medium** | 放置すると保守性・整合性がじわじわ悪化する問題 | 関連改修時またはまとめ PR で対応 |
| **Low** | 実害が限定的、または制約（OTA 互換性等）により単独対応が見合わない | 相乗り・余力対応 |
| **やらなくてよい** | 安定稼働・責務明確・歴史的資産・過剰最適化にあたり ROI が低い | **実施見送り（現状維持）** |

---

## 2. 観点1: リファクタリング対象

### High（優先対応推奨）

#### R-H1. 旧単一モデル AI 入力補助経路の完全死蔵（~1,390行＋テスト ~1,060行）と設定 UI の仕様乖離
- **対象と実測値**:
  - **プロダクション呼び出し 0件（完全死蔵）**:
    - `src/components/common/MealInputAssistSection.tsx` (575行): `src/` / `App.tsx` から参照 0件（`tests/CameraView.test.tsx:5-8, 82-149` のみ）
    - `src/hooks/cameraCapture/useMealInputAssist.ts` (553行): `src/hooks/cameraCapture/index.ts:7` の再エクスポートと `tests/useMealInputAssist.test.ts` (988行) のみ
    - 上記のみが依存する補助モジュール（計 261行）: `src/ai/mealInputAssist/policy.ts` (61行), `provider.ts` (66行), `runtime.ts` (33行), `suggestionDiagnostics.ts` (25行), `progress.ts` (20行), `runtimeAvailability.ts` (56行)
    - `src/ai/mealInputAssist/environment.ts` (77行): `subscribeMealInputAssistEnvironmentChange` (L32) の購読者は死蔵した `useMealInputAssist.ts:242` のみだが、`useSettingsAiInputAssist.ts` (L90, L103, L180, L207) が空の `Set` に向け `invalidateMealInputAssistEnvironment()` を呼び続けている
  - **推論経路では未使用だが SettingsScreen に残存（要オーナー方針確認）**:
    - `src/components/screens/SettingsScreen/MediaPipeModelSelector.tsx` (196行) ＋ `AppSettingsService.getMediaPipeClassifierModelId()`: 現行の撮影・編集推論（`multiModelMealAssistRunner.ts:100-105`）は常に 3 モデル一括実行であり、設定画面の単一モデル選択値は本番推論に反映されない（`mediapipeStaticImageProvider.ts` 内の単一モデル `.suggest()` も本番呼び出し 0件）。
    - `src/ai/mealInputAssist/localRuntimePrototype.ts` (615行) ＋ `ggufModelInstaller.ts` (297行): 本番参照は設定画面のステータス表示（`getLocalRuntimePrototypeAvailability`）のみで、推論クラス `LocalRuntimePrototypeMealInputAssistProvider` (L413-519) は本番未使用。
- **問題の本質**: 3+1 モデル比較経路への移行後に旧経路が撤去されておらず、最大 2,450 行超の死蔵コード／テストが AI・人間双方の探索ノイズと誤編集リスクを生んでいる。また設定画面に実動作へ反映されない旧 UI（単一モデル選択）が混在している。
- **推奨対応**:
  1. 純粋な死蔵ファイル群（`useMealInputAssist.ts`, `MealInputAssistSection.tsx`, `policy.ts`, `provider.ts`, `runtime.ts`, `progress.ts`, `suggestionDiagnostics.ts` 等）の撤去を検討する（※テストファイル削除は `scripts/verify-pr-gates.sh` のテスト保護ゲートと衝突するため、オーナー承認のもと明示的な方針合意を前提とする）。
  2. `MediaPipeModelSelector` / GGUF DL UI は「将来復活のために残すか・非表示/撤去するか」をオーナーが判断した上で別 PR とする。

#### R-H2. `useMultiModelCaptureAssist.ts`（1,056行）の責務過多・状態肥大化と 3 フィールド重複
- **対象と実測値**:
  - `src/hooks/cameraCapture/useMultiModelCaptureAssist.ts` (L1-1056, **1,056行 — `src/` 最大ファイル**, 直近 20 PR 中 8 PR で変更)
  - 単一フック内に **`useState` 12個 ＋ `useRef` 22個（計 34個）** を保持し、以下 4 責務が同居:
    1. 利用可否解決・設定読み込み・Prewarm (L266-325, L665-694)
    2. ローカル 3 モデル＋Gemini 並列実行・`AbortController`・世代管理 (L231-264, L327-663)
    3. 下書き採用・ロールバック・手入力スキップ判定・サジェスト選択・メモ追記の純粋状態遷移 (`adoptModel` L701-856, `selectNone` L858-899, `selectMealNameChip` L901-942, `selectCuisineChip` L944-976, `appendSkippedNoteDraft` L978-1006 — 計 306行)
    4. 比較ログ用スナップショット構築 (L1008-1030)
  - `adoptModel` 内で「AI 所有判定 → `restoreBeforeAiRef` 退避 → 値更新 → ロールバック → 手入力スキップ」の同一パターンが 3 フィールド（`mealName` L720-762 / `cuisineType` L764-801 / `noteDraft` L803-843）で重複。
  - `useEffect` のクリーンアップ 7 行が `autoRun=false` (L589-595) と `autoRun=true` (L609-615) で完全重複。
  - `tests/useMultiModelCaptureAssist.test.ts` (1,447行, 20テスト, 平均 72行/テスト) が単一フラット `describe` で肥大化し、純粋な下書き適用ルール検証まで毎回 `renderHook`＋非同期モック起動を要求している。
- **問題の本質**: 非同期オーケストレーション（I/O・競合制御）と純粋な下書き状態遷移が密結合しており、機能追加のたびに最長ファイル全体へ変更が集中する。
- **推奨対応**: 下書き採用・ロールバック・サジェスト選択・メモ追記の純粋ロジックを純関数モジュール（例: `src/domain/ai/multiModelDraftState.ts` または同ディレクトリ helper）へ抽出し、対応テストを軽量な同期単体テストへ分離する。

#### R-H3. PR #340〜#358 で新規混入したレイヤー違反 7 件
- **対象と実測値**:
  1. `src/domain/ai/aiComparisonOutcome.ts` (L6-20) — **domain 層から hooks / ai 層への逆流 5 件**:
     - L6-11: `../../ai/mealInputAssist/mediapipeStaticImageNormalizer`, `multiModelMealAssistRunner`, `types`
     - L13-16: `../../hooks/cameraCapture/captureReviewState`
     - L17-20: `../../hooks/cameraCapture/useMultiModelCaptureAssist`
  2. `src/database/services/aiComparisonLogRepository.ts` (L16) — **database 層から hooks 層への逆流 1 件**:
     - L16: `import type { CaptureReviewState } from '../../hooks/cameraCapture/captureReviewState'`
  3. `src/components/common/MealEditModal.tsx` (L15-18) — **汎用 `common/` から特定画面 `screens/camera/` への依存 1 件**:
     - L15-18: `import { MultiModelAssistSection, type MultiModelAssistUiProps } from '../screens/camera/MultiModelAssistSection'`
- **問題の本質**: 撮影画面フック起点で比較機能と編集画面統合を拡張した結果、ドメイン型が `hooks/cameraCapture/` に留まり、共通 UI が `screens/camera/` に残ったまま下位層・汎用層から参照されている。
- **推奨対応**: 共通値型（`MultiModelDraftTracking`, `MultiModelAssistAvailability`, `CaptureReviewSource`, `CaptureReviewState`, `MultiModelSlotStatus` 等）を `src/domain/ai/`（または `src/domain/`）へ昇格し、`MultiModelAssistSection.tsx` を `src/components/common/` へ移動する。

---

### Medium（まとめ PR または関連改修時に対応推奨）

| ID | 対象ファイル・行番号 | 実測値・問題点 | 推奨対応 |
|---|---|---|---|
| **R-M1** | `src/components/screens/camera/MultiModelAssistSection.tsx` (970行, L72-99, L609-970)<br>`CameraScreenContainer.tsx` (L97-137)<br>`useMealDetailEdit.ts` (L105-151) | `MultiModelCaptureAssistHookLike extends MultiModelAssistUiProps {}` が空の継承で `buildMultiModelAssistUiProps` が単なる恒等コピーになっており、撮影画面（41行）と編集フック（47行）に 15〜17 項目の同一マッピング＋`useMemo` 依存配列が重複。PR #351/#358 のように props 追加のたびに 3 箇所修正が発生。本体もスタイル定義が 362 行（37%）を占める。 | `buildMultiModelAssistUiProps`（または専用フック）が `useMultiModelCaptureAssist` 戻り値を直接変換する真のアダプタに修正し、スタイル定義（362行）を `.styles.ts` へ分離（R-H3 の `components/common/` 移動と同時実施が効率的）。 |
| **R-M2** | `src/components/screens/SettingsScreen/AiInputAssistSection.tsx` (483行, L28-118)<br>`SettingsScreen.tsx` (L63-108)<br>`tests/SettingsScreen.test.tsx` (1,515行, 40テスト, 10 mock) | 45 個の個別 props を匿名型で受け取り、ローカル AI / Gemini クラウド / 比較ログの 3 責務を 1 コンポーネントに結合。`useSettings*` フック単体テストがなく全設定検証が 1 本の重い画面テストに集中（PR #354 CI タイムアウトの温床）。 | Gemini 設定・比較ログ管理を別セクションコンポーネントへ分離し、新規追加・改修する `useSettings*` テストを軽量なフック単体テストまたは別テストファイルへ分散。 |
| **R-M3** | `src/ai/mealInputAssist/mediapipeStaticImageNormalizer.ts` (588行, L238-323 vs L449-588)<br>`multiModelMealAssistRunner.ts` (L276-278) | `extractMultiModelPredictionInsights` と `normalizePersonal3AxisResult` で 3 軸ソート・仕分け・閾値フィルタ・`deriveSceneFromDishes` が二重実装され、推論のたびに 2 回走っている（シーン導出ガード条件 L298 vs L532 に微細な乖離兆候あり）。 | 3 軸解析の中間構造を 1 回だけ計算する共通 helper を抽出し、候補正規化と比較ログ用インサイト抽出の双方から参照する。 |
| **R-M4** | `src/database/services/aiComparisonLogRepository.ts` (697行, L126-282, L542-560 vs L578-596, L649-682) | `upsertEditComparisonLogBestEffort` 内で `edit_only_no_capture_log` レコード生成（19行）が SQLite / インメモリ分岐で完全重複。v1→v2 重複統合マイグレーション（157行）・永続化 CRUD・`expo-sharing` 書き出しの 3 責務が同居。 | レコード構築の重複を helper 化し、次回スキーマ変更時にマイグレーション部を分離検討。 |
| **R-M5** | 横断的な小重複 5 系統 | ① 採用可能候補判定が 3 箇所重複（`suggestionDiagnostics.ts:3-9`, `useMultiModelCaptureAssist.ts:94-103`, `MultiModelAssistSection.tsx:101-110`）<br>② ローカルモデル表示名・短縮名の二重定義と表記ゆれ（`modelConfig.ts:59-88` vs `MultiModelAssistSection.tsx:26-37`）<br>③ `LOCAL_COMPARISON_MODEL_IDS` (`comparisonModelIds.ts:6`) が未使用のまま `useMultiModelCaptureAssist.ts:512-516` に配列ハードコード<br>④ エラー文字列サニタイズ＋正規化＋切り詰めが 3 箇所類似重複（`geminiFlashLiteProvider.ts:259-274`, `aiComparisonOutcome.ts:478-490`, `MultiModelAssistSection.tsx:112-116`）<br>⑤ バイト数整形の重複（`settingsFormatters.ts:62-81` vs `useSettingsAiComparisonLogs.ts:14-25`） | R-H1〜R-M2 の整理時にまとめて一本化。 |

---

### Low（余力対応・条件付き）

- **R-L1. 未使用ファイル・過剰エクスポートの蓄積**:
  - `src/utils/mealDetails.ts` (19行) は本番参照 0件（`tests/mealDetails.test.ts` のみ）。`DatabaseProvider.tsx:8` (`useDatabase`)、`src/database/models/index.ts:7` (`default`) も未使用。
  - `npx knip --no-config-hints` の実測で **Unused exports 57件 / Unused exported types 67件**（多くは R-H1 死蔵経路およびバレル `index.ts` の過剰再エクスポート）。R-H1 整理と併せて削減可能。
- **R-L2. Android Kotlin（`MediaPipeMealInputAssistModule.kt` / `Support.kt`）の小重複（単独 PR 非推奨）**:
  - `verifyFileSha256` (L87-119) vs `computeFileSha256` (L122-153)、単一/バッチ分類の画像デコード (L186-226 vs L260-287)、例外→エラーコード変換の 3 箇所重複があるが、**Android Kotlin 変更は OTA 互換性を破壊し APK 再ビルド＆再インストールが必要になる**ため、単独リファクタリングは非推奨。次のネイティブ変更発生時に相乗りする。
- **R-L3. `scripts/analyze_ai_model_comparison_logs.py`（959行）の `analyze_records`（414行, L322-735）**:
  - 単独 CLI として完結しテスト（683行）も充実しているため、次の分析指標追加時に集計データクラスへ整理する程度で十分。
- **R-L4. `CameraScreenContainer.tsx`（L43-80, 38行）のプリウォーム副作用**:
  - 先頭コメント（L17「ロジック0原則」）と若干ずれるが規模は小さく実害軽微。

---

### やらなくてよい（見送り推奨）

| 対象 | 行数 | 見送り理由（実測根拠） |
|---|---:|---|
| `src/database/services/BackupService.ts` | 675行 | 純粋ロジックは `src/domain/backup/`（7ファイル）へ抽出済み。本体は I/O とロールバック付き復元の単一ファサードで安定（1,581行のテストで保護）。 |
| `src/database/services/MealService.ts` | 649行 | 純粋ロジックは `src/domain/meals/`（4ファイル）へ抽出済み。SQLite 最適化クエリ＋メモリフォールバックの単一窓口であり、分割すると逆に CRUD の探索性が悪化する。 |
| `src/ai/mealInputAssist/multiModelMealAssistRunner.ts` | 560行 | 3モデル一括推論・旧ネイティブ逐次フォールバック・Gemini アダプタで責務が明快。小重複のみで分割メリットなし。 |
| `src/ai/mealInputAssist/geminiFlashLiteProvider.ts` | 548行 | 画像縮小/EXIF 除去・リクエスト構築・JSON パース・エラーサニタイズ・タイムアウト制御が 1 プロバイダとして高凝集。 |
| `src/domain/ai/aiComparisonOutcome.ts` | 574行 | **R-H3 の型逆流解消のみ行い、ファイル分割はしない**。類似度計算・3項目評価・シリアライズが単一ドメイン仕様として見通しが良い。 |
| `src/database/services/geminiAssistConfigStore.ts` | 322行 | 認証情報隔離専用 DB の単一責務ストア。過不足なし。 |
| `scripts/lib/check-native-changes.cjs` / `verify-ota-compatibility.sh` | 782 / 125行 | PR #359 で整備されたばかりで依存ゼロ・単一モジュール完結・1,021行のテストで保護済み。分割する意味がない。 |
| `RecordsScreen.tsx` / `SearchScreen.tsx` / `StatsScreen.tsx` | 583 / 532 / 409行 | 低チャーンで安定稼働中。 |
| `scripts/` のオフライン ML 学習・監査 Python 群（`build-review-gallery.py` 3,108行 等） | 計 ~3.8万行 | オフライン ML 実験・監査資産であり `scripts/README.md` でカタログ管理済み。アプリ品質に影響しない。 |
| `tests/MealService.test.ts` / `tests/BackupService.test.ts` | 2,593 / 1,581行 | 直近 20 PR で変更 0回。モック数が少なく（2件 / 6件）高信号であり、セクション `describe` も明確なため今すぐ分割する必要はない。 |

---

## 3. 観点2: ドキュメントドリフト

### High（優先修正推奨 — 10 件）

| ID | ドキュメントと行番号 | 現在の誤記・陳腐化 | 実装側の事実（根拠） | 実害 |
|---|---|---|---|---|
| **D-H1** | [docs/engineering/eas-update-guidelines.md](../engineering/eas-update-guidelines.md) L86, L59, L136 | `EXPO_UPDATE_URL` が `https://u.expo.dev/c2f7dc2a-6098-44ba-b2c5-7f9cb65d3d41`。ロールバック例が `--channel production`。 | `app.json` L9, L100 および `android/app/src/main/AndroidManifest.xml` L26 の実 UUID は **`8cf86ba7-bcbd-4c21-bc72-a0d1ac504743`**。`package.json` L39 の `update:publish` は `--branch production --platform android`。 | Manifest 再構成や緊急ロールバック時に誤った URL / CLI オプションを使い OTA 配信事故を起こす。 |
| **D-H2** | [docs/engineering/context-map.md](../engineering/context-map.md) L55, L58-61, L89 | ① L55 に削除済み `tests/StatsSettingsScreens.test.tsx`<br>② L58-60 に死蔵 `useMealInputAssist.ts` と旧メモ 2 件（`ai-input-assist-phase1.md` / `local-ai-provider-spike.md`）を `Read first` 指定し、PR #340〜#359 新設モジュール 10 件超（`useMultiModelCaptureAssist.ts`, `MultiModelAssistSection.tsx`, `multiModelMealAssistRunner.ts`, `geminiFlashLiteProvider.ts`, `geminiAssistConfigStore.ts`, `aiComparisonLogRepository.ts`, `aiComparisonOutcome.ts`, `logSanitizer.ts`, `analyze_ai_model_comparison_logs.py`, `check-native-changes.cjs`）が全欠落<br>③ L61 Preserve が `user-triggered, local-first, and tap-to-apply only` のまま | ① PR #327 で `tests/StatsScreen.test.tsx` / `tests/SettingsScreen.test.tsx` へ分割済み<br>② 現行 AI 補助は `useMultiModelCaptureAssist.ts` が本体で、capture review は自動実行・編集はオンデマンド・任意クラウド Gemini 候補あり | AI エージェントが毎タスク最初に読む最重要索引が死蔵ファイル・不存在テスト・矛盾制約を案内し、初動探索と設計判断を狂わせる。 |
| **D-H3** | [AGENTS.md](../../AGENTS.md) L66 | 「実験的・プロトタイプ機能（MediaPipe 等）は、指示なく default runtime や永続化契約へ昇格しない。」 | [docs/architecture/tech-spec.md](../architecture/tech-spec.md) L49 通り、MediaPipe (`mediapipe-static-image`) は既に正式な current default runtime に昇格済み。 | システムルール最上位の禁止例示に現役デフォルト機能が残っており、MediaPipe 改修時に AI が誤制約を発動するリスクがある。 |
| **D-H4** | [docs/engineering/development-workflow.md](../engineering/development-workflow.md) L75, L78, L101, L109, L133<br>[docs/engineering/dependency-policy.md](../engineering/dependency-policy.md) L163-164, L224<br>`.github/pull_request_template.md` L1-42 | ① 計画・実装担当が旧名 `Argon` / `Gemini 3.8 Flash High` のまま（計 8 箇所）<br>② PR テンプレートに [AGENTS.md](../../AGENTS.md) L24 で必須と定める「設計条件チェックリスト (Design Criteria Checklist)」がなく、L40 の `npm run verify` 内訳も旧 6 ゲートのみ | PR #343 で `AGENTS.md` L36, L39 は **Neon** / **Gemini 4 Hydrogen High** へ更新済み。`package.json` L37 の `verify` は 10 ゲート構成。 | 多エージェント体制ルールが文書間で矛盾し、PR テンプレート使用時に必須チェックリストが抜ける。 |
| **D-H5** | [docs/product/progress.md](../product/progress.md) L13-16, L47, L63, L75, L108-119 | 「user-triggered なメモ下書き作成のみ」「自動的な AI 解析: 未実装」「クラウド API を使った補完解析: 未実装」「`AIで提案を作成` ボタン・current stage / 残り時間表示」と PR #326 以前のまま全面陳腐化。Settings 項目に Gemini 設定・比較ログ・OTA 確認が未記載。 | 撮影後自動 3+1 モデル比較、編集時オンデマンド 3+1 比較、任意 Gemini 候補、比較ログ JSONL 書き出し/削除、EAS Update 確認がすべて実装済み。 | オーナー・AI が実装済み機能を未実装と誤認する。 |
| **D-H6** | [docs/engineering/mediapipe-overview.md](../engineering/mediapipe-overview.md) L46-47, L81, L89, L128 | ① Mermaid 図と L81 が「保存済み記録の編集画面（`MealEditModal`）は引き続き設定画面で選んだ単一モデルを実行」と記載<br>② L128 の Runbook が `LABEL_MAPPING` を旧場所 `mediapipeStaticImageNormalizer.ts` と案内<br>③ L89 の `noteDraft` 合成が `personal_dual_dish` 限定表現 | ① `useMealDetailEdit.ts` L99-103 により編集画面も 3+1 モデル比較化済み（PR #344〜#349）<br>② PR #329 で `src/ai/mealInputAssist/mediapipeLabelMappings.ts` L11 へ分離済み<br>③ PR #353 で 9 クラス / 23 クラスも含む全 4 候補で `noteDraft` 生成対応済み | MediaPipe 系の正本入口ドキュメントが編集挙動とマッピング編集先ファイルを誤案内している。 |
| **D-H7** | [docs/architecture/tech-spec.md](../architecture/tech-spec.md) L56, L59, L65 | ① L56 が `noteDraft` 自動入力を `personal_dual_dish` 限定と記載<br>② L59 に本番非使用の 4 段階 stage（`準備 / model 読み込み / 画像解析 / 下書き整形`）・残り時間表示が残存<br>③ L65 が `Gemini (Flash-Lite)` 固定表現で、モデル切替・60s タイムアウト・`maxOutputTokens: 2048`・`thinkingLevel` 制御・経過秒・単独リトライが未記載 | `mediapipeStaticImageNormalizer.ts` L349-379 / `useMultiModelCaptureAssist.ts` L803-843（全 4 候補 `noteDraft` 統一）、`geminiConfig.ts` L1-41, L97-115（4 プリセット＋カスタム ID, `60_000ms`, `2048`, `supportsGeminiThinkingConfig`）、`MultiModelAssistSection.tsx` L140-142, L326-405（経過秒表示・Gemini 単独再試行）。 | 現行アーキテクチャ仕様が PR #351〜#358 の挙動と乖離し、仕様退行を誘発する。 |
| **D-H8** | [docs/ux/screen-designs.md](../ux/screen-designs.md) L30-31, L52<br>[docs/ux/user-flows.md](../ux/user-flows.md) L14, L24, L35 | CaptureReview の説明が「compact 3-row」のみで 4 行目の任意 Gemini 行・経過秒表示・行内「再試行」ボタンが欠落。`noteDraft` 自動入力の対象が `personal_dual_dish`（または Gemini）限定のまま。編集モーダルの 4 候補目も `Gemini (Flash-Lite)` 固定表現。 | `MultiModelAssistSection.tsx` L140-142, L269-271, L326-405 および `useMultiModelCaptureAssist.ts` L803-843 で全 4 候補 `noteDraft` 統一・選択中 Gemini/Gemma モデル短縮名タグ・経過秒・単独リトライを実装済み。 | UI 改修・テスト設計の期待値が実 UI とずれる。 |
| **D-H9** | [docs/domain/database-design.md](../domain/database-design.md) L11, L20, L65-68 | ① `Schema Versioning` (L65-68) が `DiningMemory.db` のみで、`DiningMemoryAiComparison.db` (`user_version = 2`) と `DiningMemoryGeminiConfig.db` (`user_version = 2`) の記載なし<br>② `ai_model_comparison_logs` の `meal_id` UNIQUE インデックス・v1→v2 重複統合マイグレーション・Gemini 失敗時のサニタイズ済み `errorMessage`（最大 240 文字）保存仕様が未記載<br>③ L11 が「Post-capture 3-model」限定表現 | `aiComparisonLogRepository.ts` L20, L235-282（`AI_COMPARISON_DB_SCHEMA_VERSION = 2`, `idx_ai_comparison_logs_meal_id_unique`, `consolidateDuplicateMealRows`）、`geminiAssistConfigStore.ts` L10（`GEMINI_CONFIG_DB_SCHEMA_VERSION = 2`）、`aiComparisonOutcome.ts` L505-510（Gemini 限定 `errorMessage` シリアライズ）。 | DB マイグレーション改修時に独立 2 DB のバージョン契約や UNIQUE 制約を見落とすリスクがある。 |
| **D-H10** | [scripts/README.md](../../scripts/README.md) L4, L13, L93, L98, L102, L116, L149, L155, L163 | ① L98 に重複テーブル区切り線 `\|---\|---\|---\|---\|` があり表が破損<br>② 本数が「共通 12 本 / 計 44 本」のまま<br>③ L116 は「全 340 件」なのに L149/L155/L163 が「338 件」と内部矛盾<br>④ L102 の `check-docs.cjs` 説明に未実装の「メタ情報」検査と記載 | 実スクリプト数は **45 本**（共通/ツール 13 本: `lib/check-native-changes.cjs` 追加分）。Python `unittest` 実測は **29 スイート / 340 件**（表の各行合算も 340）。`check-docs.cjs` に Meta 検査はない。 | カタログ表の表示崩れとテスト件数ベースラインの混乱。 |

---

### Medium（早めの同期推奨 — 要点一覧）

| ID | ドキュメント | 主なドリフト内容（実装側との乖離） |
|---|---|---|
| **D-M1** | [docs/engineering/dependency-policy.md](../engineering/dependency-policy.md) L71, L77-78, L81, L240-260 | Tier 1 固定バージョンが旧版（`react-native 0.88.1` → 実 `0.88.2`、`screens ~4.30.0` → 実 `~4.31.0`、`safe-area-context ~5.10.1` → 実 `~5.11.1`）。`react-native-zip-archive` が「モデル展開用」と誤記（実用途は `BackupService.ts` のバックアップ ZIP）。CI `static-analysis` / `test` / `native-build` 説明に `verify-pr-gates`・`check:deps`・`test:python:fast` 漏れや `--runInBand` 誤記、`package-lock.json` 単独表記の自己矛盾あり。 |
| **D-M2** | [README.md](../../README.md) L96, L100, L149-150, L178, L222 | `.env` 例にアプリ未参照の `EXPO_PUBLIC_GEMINI_API_KEY` が残存（Gemini キーは設定画面から `DiningMemoryGeminiConfig.db` へ保存）。Local AI 説明が単一 `.task`・4段階 stage 前提のまま。`build:android:release` 出力一覧に `mapping/`（R8 マッピング）欠落。`update:check` のパッケージ単位 lockfile 実体検査が未反映。 |
| **D-M3** | [TASKS.md](../../TASKS.md) L11-12, L18, L34〜 | `Now` L11 に実態と逆の「review 中の live preview 停止」記述（実際は背面マウント維持）。`Next` L18 の `issue-13` は Phase 1〜4 実装済み・方針進化済み。`Done` が 2026-11-26（PR #318）で停止しており PR #320〜#359 が未反映。 |
| **D-M4** | [PLANS.md](../../PLANS.md) L12-75, L99 | `Read First` が死蔵ファイル（`useMealInputAssist.ts` / `MealInputAssistSection.tsx`）および削除済みテスト（`tests/StatsSettingsScreens.test.tsx`）を参照。 |
| **D-M5** | [docs/engineering/eas-update-guidelines.md](../engineering/eas-update-guidelines.md) L27, L162 | 存在しないディレクトリ `src/theme/*` を例示（実在は `src/constants/Colors.ts`, `Styles.ts`）。開発時手順に Bare Workflow 非対応の `Expo Go` を言及。 |
| **D-M6** | [docs/engineering/mediapipe-dataset-recovery.md](../engineering/mediapipe-dataset-recovery.md) L20 | Python テスト件数が旧固定値「全 20 スイート（266 件）」（実測: 29 スイート / 340 件）。`scripts/README.md` へのリンク参照に改めると再ドリフトを防げる。 |
| **D-M7** | [docs/engineering/immediate-improvements.md](../engineering/immediate-improvements.md) L34, L38, L54, L72, L75-80 | CI 記述が旧構成、`image-resizer` 関連ファイルが `useCameraCapture.ts` と誤記（実参照は `src/media/*`, `preparedPhoto.ts`, `geminiFlashLiteProvider.ts`）、`node_modules/.../FileSystemUploadTask.swift` への不安定な相対リンク残存、完了済みのアイコン生成スクリプト（`scripts/generate-icons.py`）が `status: open` のまま。 |
| **D-M8** | [docs/engineering/food-labeling-guidelines.md](../engineering/food-labeling-guidelines.md) L15, L58<br>[docs/engineering/mediapipe-labeling-workflow.md](../engineering/mediapipe-labeling-workflow.md) L53 | 「MediaPipe path を app 全体の default runtime にしない」記述が現行 `tech-spec.md` と矛盾して読める（「このスクリプト群側からアプリ本体のランタイム選択を変更しない」旨の表現へ調整推奨）。 |
| **D-M9** | [docs/ux/screen-designs.md](../ux/screen-designs.md) L79（および参考: `AiInputAssistSection.tsx` L158, L280, L377） | 比較ログ管理ブロックの説明が「撮影後 3 モデル比較ログ」に限定（実態は撮影後・編集時かつ任意 Gemini 含む 4 候補対応）。実装側 UI コピーにも一部旧文言が残っているため調整時に整合させるとよい。 |
| **D-M10** | [docs/engineering/development-workflow.md](../engineering/development-workflow.md) L55 | `issue-12` を「GitHub Issue 未起票の例」としているが、実際は GitHub Issue #109 として起票・完了済み。 |

---

### Low（余裕があれば整備）
- [README.md](../../README.md) L6-11（`今できること` に AI 入力補助・ライブラリ追加・ZIP バックアップを追記）
- [docs/product/overview.md](../product/overview.md) L33（将来構想の「AI による料理認識や入力補助」を「より高精度な…」へ微調整）
- [docs/index.md](../../docs/index.md) L21-37（`For Implementation` に `immediate-improvements.md` が抜けている）
- [docs/engineering/coding-standards.md](../engineering/coding-standards.md) L17-25（ディレクトリ一覧に `src/ai/` と `src/utils/` が抜けている）
- [docs/engineering/github-security-settings.md](../engineering/github-security-settings.md) L19（`static-analysis` リストに PR 時 `Verify Machine PR Gates` を補足）
- `docs/working/implementation-checklist-2026-04.md`（全 12 Phase 完了済みの作業メモ残存）
- [docs/engineering/mediapipe-overview.md](../engineering/mediapipe-overview.md) L89（「副菜 15 クラス」に `side_none` 含む旨を補足し `modelConfig.ts` の「14 種」表記と整合）

---

### `scripts/check-docs.cjs` が見逃している盲点
現在 `npm run check:docs` は 71 ファイル検査・0 errors で通過するが、構造的に以下を検知できない:
1. `scripts/README.md` や `.jules/rules.md` が `getActiveMarkdownFiles()` (L177) のスキャン対象外。
2. Markdown リンク構文（`[label]` と `(relative-path)` の組）のみを検証し、`` `tests/StatsSettingsScreens.test.tsx` `` や `` `src/theme/*` `` のようなバッククォート表記パスの存在確認をしない。
3. `SPEC_DRIFT_RULES` (L105-121) が Phase 1 時代の 3 パターンのみで、旧エージェント名（`Argon` / `Gemini 3.8 Flash High`）の残留を検知できない。
4. `docs/engineering/immediate-improvements.md` L72 の `../../node_modules/...` リンクは `npm ci` 後のみ通るため、クリーン環境での破壊要因になる。

### やらなくてよい（更新不要な歴史的記録）
- `docs/deprecated/*`: 明確に退役済みの歴史アーカイブ（`check-docs.cjs` 除外対象）。
- `docs/architecture/food-labeling-pipeline.md`: [docs/index.md](../index.md) L78 で Historical Design Memo と明示済み。
- `docs/issues/issue-01`〜`issue-28` の完了済み Issue: 完了当時の受入証跡として不変保持すべき（未完了扱いの `issue-13` のみ `TASKS.md` と合わせてステータス整理検討）。
- `docs/notes/*` 内の過去調査・ベンチマーク・スパイク記録本体（`ai-input-assist-phase1.md`, `local-ai-provider-spike.md` 等）: 歴史記録として残し、`context-map.md` の `Read first` から外すだけでよい。
- `TASKS.md` の `Done / Historical Notes` 内の過去 PR 実績記述（当時時点のモデル名やテスト件数）。

---

## 4. 観点3: AI開発コストの削減

### 実測ベースライン（`main 36d4c69`）

#### コード・ドキュメント規模の偏り
- `src/`: **24,198行** / `tests/`: **28,191行**（54ファイル, 817テスト） / `scripts/`: **28,675行**（47ファイル） / `scripts/tests/`: **13,238行**（29ファイル, 340テスト）
- `docs/`: **75ファイル / 11,611行** のうち、**71.5%（8,304行）** が履歴・アーカイブ領域（`docs/deprecated/` 4,086行、`docs/issues/` 2,131行、`docs/notes/` 1,978行、`docs/working/` 109行）。
- 直近 20 PR（PR #340〜#359）の変更実績:
  - AI 入力補助 4 ファイル（`useMultiModelCaptureAssist.ts` 1,056行, `MultiModelAssistSection.tsx` 970行, `useMultiModelCaptureAssist.test.ts` 1,447行, `CameraView.test.tsx` 774行 = **計 4,247行**）に 8/20 PR（40%）が集中。
  - Python スクリプト変更は **3/20 PR（15%）**、依存関係（`package*.json` / `app.json`）変更は **4/20 PR（20%）** のみ。

#### ローカル検証コマンド実測時間
| コマンド | 実測時間 | 備考 |
|---|---:|---|
| `npm run check:react-versions` | 0.28s | 高速 |
| `npm run check:docs` | 0.29s | 高速（71 files） |
| `npm run check:deps` | 1.00s | `knip --include dependencies,unlisted` |
| `npm run format:check` | 2.28s | Prettier 全ファイル検査 |
| `npm run lint` | 3.11s | ESLint（`.eslintcache` あり） |
| `npm run type-check` | 3.71s | `tsc --noEmit` |
| `npm run verify:quick` | 4.96s | 変更なし時（type-check + lint + `--onlyChanged`） |
| `npm test` (Jest 54 suites / 817 tests) | ~11–14s | `tests/verifyPrGates.test.ts` が子プロセスで `npx eslint` 起動（10.6s） |
| `npm run test:python:fast` (29 suites / 340 tests) | **17.18s** | **`test:python` と完全同一コマンド。Jest 全件より遅い** |
| `npm run check:expo-doctor` | ネットワーク依存 | `devDependencies` 未登録で毎回 `npx --yes`＋外部通信 |

---

### High（優先対応推奨 — 4 件）

#### C-H1. `context-map.md` の刷新とワークフロー正本の一本化（迷い・手戻りの削減）
- **現状のコスト**:
  - D-H2 の通り `context-map.md` が旧経路（`useMealInputAssist.ts`）と旧メモを案内しているため、AI が毎タスク最初に死蔵コード・旧仕様を読んで 3〜5 ターン遠回りする構造になっている。
  - Multi-Agent Workflow・Two-Phase Verification・PR 要件が `AGENTS.md` / `.jules/rules.md` / `development-workflow.md` / `dependency-policy.md` の 4 箇所に重複し、モデル名ドリフト（D-H4）や Docs-only PR の検証範囲の曖昧さ（`AGENTS.md` は一律 `npm run verify`、一方 `development-workflow.md` L203/258 は `check:docs` 中心と記載）を生んでいる。
- **具体的改善**:
  1. `context-map.md` の `AI Input Assist` 節と `Expo / OTA` 節を現行構成へ全面刷新し、AI 関連モジュールを「現行本番（3+1比較）／補助非既定（GGUF）／退役候補」で 5 行表に整理する。
  2. Multi-Agent 担当モデル名・詳細手順の正本を `development-workflow.md`（または `AGENTS.md`）1 箇所に絞り、他文書はリンク参照にする。
  3. Docs-only PR の標準ローカル検証手順を明文化する。
- **期待効果**: AI の初動探索ターン数・旧経路誤読・レビューチェックリスト漏れによる手戻りを即座に削減。

#### C-H2. `.github/workflows/ci.yml` の過剰実行排除（CI 時間・待機コストの大幅削減）
- **現状の無駄（`.github/workflows/ci.yml` L7-176）**:
  1. **`concurrency` 設定がない**: `sync-github-status.yml` L19-21 にはあるが最も重い `ci.yml` に欠落。連続 push や本文編集で古いランが並行浪費される。
  2. **`edited` / `labeled` イベントで全 3 ジョブがフル再実行**: PR 本文を 1 文字直しただけで `npm ci` ×2・型/Lint・`expo-doctor`・Jest 817件・Python 340件・条件次第で Android APK ビルドまで全走する（本来再判定が必要なのは `verify-pr-gates.sh` のみ）。
  3. **Docs-only PR でも全チェック・全テストが実行**: PR #343（`AGENTS.md` のみ変更）のような docs-only PR でもフル CI が走る。
  4. **80〜85% の PR で不要な `expo-doctor` と Python 340 件（17.2s）を毎回実行**: 直近 20 PR で Python 変更は 15%、依存変更は 20% のみ。
- **具体的改善**:
  1. `ci.yml` トップレベルに `concurrency: { group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}, cancel-in-progress: true }` を追加。
  2. `Verify Machine PR Gates` を `npm ci` 不要の軽量ジョブ（`pr-gates`）へ分離するか、`static-analysis` / `test` / `native-build` 側で `edited`/`labeled` 時に重いステップをスキップ（※GitHub Ruleset / Branch Protection の必須チェック名と整合させること）。
  3. 既存 `native-build` と同じ軽量 `git diff --name-only` 判定を用い、Docs-only PR では `check:docs`＋`pr-gates` のみ実行、Python テストは `scripts/**` / `config/**` / `prompts/**` 変更時（および `main` push 時）、`expo-doctor` は `package*.json` / `app.json` / `app.config.*` / `android/**` 変更時（および `main` push 時）に限定する。
- **期待効果**: PR 本文修正時の CI 完了を数分→十数秒へ短縮、Docs-only PR の CI コスト約 80% 削減、通常 JS/TS PR での `expo-doctor` 外部通信フレークを排除。

#### C-H3. ローカル検証（`npm run verify` / `verify-pr-gates.sh`）の空振り・外部依存解消
- **現状の無駄（`package.json` L25, L28-29, L37 / `scripts/verify-pr-gates.sh` L39-58）**:
  1. **コミット前 `npm run verify` の確定失敗**: `verify-pr-gates.sh` は既定で `origin/main...HEAD` を比較するため、編集後・コミット前に `npm run verify` を叩くと 1 ステップ目で `Zero diff detected` で必ず落ち、AI が空振りする。
  2. **ネットワーク依存 `npx --yes expo-doctor` の常時直列実行**: 外部通信・オフライン・Expo 側パッチ更新直後の失敗で、無関係な機能 PR や docs PR の `npm run verify` が止まる。
  3. **Docs-only 用の軽量ゲート（`verify:docs`）不在** と、`test:python` / `test:python:fast` の完全重複（ともに全 340 件・17.2s 実行）。
- **具体的改善**:
  1. `package.json` に `verify:docs`（`npm run check:docs`）を追加し、Docs-only PR の標準検証パスを定義する。
  2. `verify-pr-gates.sh` に未コミット差分向けモード（例: `--working-tree`）を追加するか、`development-workflow.md` に「`verify` はコミット後に実行、コミット前は `verify:quick`」と明記する。
  3. `npm run verify` で `check:expo-doctor` と `test:python:fast` を差分条件付きラッパーにするか、少なくとも `AGENTS.md` / `package.json` 上で `verify:app`（JS/TS アプリ変更向け）と `verify:full`（依存・Python 含むフルゲート）の使い分けを検討する。
- **期待効果**: ローカル `verify` の 1 回目空振り・外部ネットワーク待ち・不要な 17 秒 Python テスト待機を削減。

#### C-H4. 最頻出ホットスポット 4 ファイル（計 4,247行）の軽量化（R-H2 / R-M1 連動）
- **現状のコスト**: 直近 20 PR の 40% が接触する `useMultiModelCaptureAssist.ts` (1,056行) + `MultiModelAssistSection.tsx` (970行) + `useMultiModelCaptureAssist.test.ts` (1,447行) + `CameraView.test.tsx` (774行) が単一ファイル肥大化しており、軽微な調整ごとに約 3.5〜4.5 万トークンの読み込みが発生。また `tests/SettingsScreen.test.tsx` (1,515行) も 4/20 PR で変更されている。
- **具体的改善**:
  - R-M1 の `MultiModelAssistSection.styles.ts` 分離（-362行）と R-H2 の純粋下書きロジック抽出。
  - `tests/useMultiModelCaptureAssist.test.ts` を機能別（`capture-auto` / `edit-manual` / `gemini-parallel` 等）へ分割し、`tests/SettingsScreen.test.tsx` から独立 3 ブロック（EAS Update / 比較ログ / Gemini 設定、L1248-1515）を分離。
- **期待効果**: 高頻度タスク 1 回あたりの AI 読み込みトークンを **25〜40% 削減**。

---

### Medium（低コストで効果が高い補助改善）

- **C-M1. ルート `.rgignore` の新設による grep ノイズの機械遮断**:
  - `context-map.md` L74 で「`docs/deprecated/` と `docs/working/` を grep 除外する」と自然言語指示しているが `.rgignore` が存在しない。実測で `docs/` 内 grep の 15〜35% が `docs/deprecated/`（4,086行）にノイズヒットする。
  - ルートに `.rgignore`（`docs/deprecated/`, `docs/working/` を指定）を 1 ファイル置くだけで、`rg` を使う AI 探索から古い仕様ノイズを機械的に排除できる（必要時は `--no-ignore` で参照可能）。
- **C-M2. `check-docs.cjs`・`verify-pr-gates.sh`・`tests/verifyPrGates.test.ts` の小さな穴埋め**:
  - `scripts/check-docs.cjs` L177 に `scripts/README.md` を追加（テーブル破損・リンク切れを検知可能に）。
  - `scripts/verify-pr-gates.sh` L65 の `eslint-disable` 検査対象に `'*.cjs'` を追加（782行の `check-native-changes.cjs` 等をカバー）。
  - `tests/verifyPrGates.test.ts` L296 は `spawnSync('npx', ['eslint', tempSrc])` を呼ぶためサンドボックス環境（`~/.npm` 不可）で失敗しやすく起動も重い。`process.execPath`＋ローカル `./node_modules/eslint/bin/eslint.js` 呼び出しに変えるとオフライン・サンドボックス耐性と実行速度が向上する。

---

### Low（余力対応）
- **C-L1. `tests/verifyOtaCompatibility.test.ts`（1,021行, 69回 `spawnSync`）の高速化**:
  - 純粋判定ロジック（パッケージ分類・lockfile 解析）を `scripts/lib/check-native-changes.cjs` から直接 `require()` してインメモリ単体テスト化し、フル `git init`＋`bash` E2E を代表 3〜5 ケースへ絞ることで `npm test` の毎回起動コスト（現在 12.7s）を短縮できる。

---

### やらなくてよい（過剰最適化で見送り推奨）

| 案 | 見送り理由（定量根拠） |
|---|---|
| **`AGENTS.md` (75行)・`docs/index.md` (91行)・`.jules/rules.md` (68行) の過度な短縮・1 ファイル統合** | 入口 4 文書（＋`context-map.md` 115行）の合計は **349行** と十分に軽量。課題は長さではなく重複による矛盾であり、特に `.jules/rules.md` は `verify-pr-gates.sh` で独立保護されているため統合すべきでない。 |
| **CI の `static-analysis` と `test` を 1 ジョブ統合して `npm ci` を 1 回にする** | キャッシュあり `npm ci` は短く、現状の 2 ジョブ並列のほうが wall-clock 時間は速い。統合は逆効果。 |
| **`docs/deprecated/`（4,086行）や過去 ML Python スクリプト群の物理削除** | 監査証跡・論文的根拠を失うリスクが高い。`.rgignore` と CI 差分条件化で **削除せずに AI コストをほぼゼロ化** できる。 |
| **`tests/MealService.test.ts` / `tests/BackupService.test.ts` の今すぐ分割** | 直近 20 PR で変更 0回。今触っても ROI が低く、`verify-pr-gates.sh` のテスト保護とも調整コストが出る。次に該当層を触る時で十分。 |
| **`tests/` への `no-explicit-any` 強制や `scripts/*.cjs` 全体への厳格 ESLint 後付け** | モック・既存スクリプトのノイズ修正 PR を量産する割に AI コスト削減効果が薄い。 |
| **`check-docs.cjs` への見出しアンカー検証・文体 Lint 追加** | 日本語マルチバイト見出しの slug 規則で false positive を生み、AI の無意味な手戻りを増やす（現行の決定論的方針を維持すべき）。 |

---

## 5. 推奨フォローアップ計画（本当に重要なものだけ最小 PR 構成）

「すべてを直す」のではなく、**効果が高くリスクが低い順**に以下の 4〜5 PR へ絞って実施することを推奨する。

| 順序 | 推奨 PR スコープ | 対応項目 | 規模・リスク | 主な効果 |
|---|---|---|---|---|
| **Batch 1（最優先）** | **重大ドキュメント同期 ＋ 入口整備** | D-H1〜D-H10, 主要 Medium（D-M1〜D-M10）, C-H1, C-M1（`.rgignore` 新設、`.github/pull_request_template.md` 更新） | Docs-only（極小リスク） | OTA UUID 事故防止、AI 探索ターン数・誤読・レビュー手戻りの即効削減 |
| **Batch 2（検証効率化）** | **CI & ローカル検証ゲート最適化** | C-H2（`ci.yml` `concurrency`・`pr-gates` 分離・差分条件化）, C-H3（`verify:docs`・未コミット時扱い整理）, C-M2（`check-docs.cjs` / `verify-pr-gates.sh` 盲点補修） | CI / Script 小改修（※Ruleset 必須チェック名要確認） | PR 本文編集・Docs PR・通常 JS PR の待機時間とフレーク大幅削減 |
| **Batch 3（死蔵コード撤去）** | **旧単一モデル AI 経路の撤去** | R-H1（完全死蔵 ~1,390行＋死蔵テスト ~1,060行の削除）＋ R-L1 の関連 unused export 整理 | コード削除（※テスト削除ゲートと `MediaPipeModelSelector` / GGUF UI の存廃をオーナー事前合意） | 最大 2,450 行の死蔵ノイズ根絶、AI 誤編集リスク排除 |
| **Batch 4（設計健全化）** | **レイヤー違反解消 ＋ 比較 UI アダプタ統合** | R-H3（レイヤー違反 7 件解消：`domain/ai` 型昇格、`MultiModelAssistSection` を `components/common/` へ移動）, R-M1（スタイル分離＋`buildMultiModelAssistUiProps` 真のアダプタ化）, R-M5（小重複一本化） | 中規模リファクタ（挙動変更なし・OTA 安全） | 撮影/編集間の重複 40 行解消、今後の UI 変更箇所を 3→1 箇所へ集約 |
| **Batch 5（必要時・ホットスポット軽量化）** | **`useMultiModelCaptureAssist` 純関数抽出 ＋ 頻出テスト分割** | R-H2（下書き採用/ロールバック純関数化）, C-H4（`useMultiModelCaptureAssist.test.ts` / `SettingsScreen.test.tsx` 分割）, 余力で R-M2 / R-M3 / R-M4 | 中規模リファクタ（次の AI 入力補助改修前後に実施） | 最頻出ホットスポットの読み込みトークン 25〜40% 削減、テスト保守性向上 |
