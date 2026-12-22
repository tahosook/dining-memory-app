# Verification Checklist (検証基準・実機確認チェックリスト正本)

## Meta
- Purpose: 日常 PR の定型的な実機確認を削減するための変更区分（Tier 0〜3）、自動化済みカバレッジ対応表、実機必須チェックリスト、および非機密証跡フォーマットの単一正本を定義する。
- Audience: 開発者、AI エージェント、レビュアー、リリース担当者。
- Update trigger: CI 検証ゲート、自動テスト範囲、カメラ / MediaPipe / Release APK / OTA 運用の前提が変わったとき。
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/engineering/development-workflow.md](development-workflow.md), [docs/engineering/dependency-policy.md](dependency-policy.md), [docs/engineering/eas-update-guidelines.md](eas-update-guidelines.md), [docs/engineering/release-keystore-guidelines.md](release-keystore-guidelines.md), [docs/ux/user-flows.md](../ux/user-flows.md)

---

## 1. 基本方針

本アプリは Android Bare Workflow のネイティブアプリ（`expo-camera`、MediaPipe Tasks Vision、`expo-sqlite`、`react-native-zip-archive`、カスタム Kotlin モジュール等）であるため、Web 向けブラウザ E2E やスクリーンショットのみでの代替検証は行いません。

その代わり、本リポジトリでは以下の境界により**日常 PR の定型的な実機確認を不要化**し、実機確認を**実機でしか検証できない領域・イベントのみ**に集約します。

1. **Tier 0 / Tier 1（日常のドキュメント・JS/TS・純粋 JS 依存変更）**: `npm run verify`（9 つの決定論的ゲート）および CI（`static-analysis`, `test`）と `npm run update:check` により保護し、**定型の実機確認を必須としない**。
2. **Tier 2 / Tier 3（ネイティブ境界・カメラ・MediaPipe・署名 APK・OTA 配信）**: 機械検証をすべて通した上で、変更・イベントに該当する**最小限の実機チェックブロック（第 4 節 A〜D）のみ**を実施する。
3. **不変条件**: データ形式（SQLite スキーマ）、同期・バックアップ/復元意味論、保存時 EXIF/ファイル契約、プライバシー原則（AI 任意・手動保存非ブロック・証跡への機微情報非記載）は緩和・変更しない。

---

## 2. 変更区分別 実機確認要否マトリクス (Tier 0〜3)

PR を起票する際は、差分の内容から以下のいずれかの Tier に分類します（複数に跨る場合は最も高い Tier を適用）。

| Tier | 対象となる変更の例 | 必須の機械検証（ローカル / CI） | 実機確認の要否 |
| :--- | :--- | :--- | :--- |
| **Tier 0**<br>Docs / Scripts / Tests | `docs/**`, `*.md`, `scripts/**`, `tests/**`, `.github/**` | ・`npm run verify`（docs-only 時は `npm run check:docs`＋`npm run verify:pr-gates`）<br>・CI: `static-analysis`（docs-only 以外は `test` も実行） | **不要** |
| **Tier 1**<br>日常 JS/TS・UI・純粋 JS 依存 | `src/screens/**`, `src/components/**`, `src/hooks/**`, `src/domain/**`, `src/database/**`（スキーマ変更なし）, `src/utils/**`, `src/ai/**`（JS 層）, Tier 3 純粋 JS 依存更新 | ・`npm run verify`<br>・`npm run update:check` / `npm run update:rehearse`（CI `native-build` で Dry-Run 自動実行）<br>・CI: `static-analysis`, `test`, `native-build` | **原則不要**<br>（※複雑アニメーションや見た目の目視確認を行いたい場合のみ任意） |
| **Tier 2**<br>ネイティブ境界・ビルド設定・Tier 1 依存 | `android/**`, `app.json`, `app.config.*`, `babel.config.*`, `metro.config.*`, `eas.json`, `fingerprint.config.*`, `.fingerprintignore`, Tier 1 ネイティブ依存, Expo SDK | ・`npm run verify`<br>・`npm run test:android`（CI `native-build` 含む）<br>・`npm run build:android:debug`（CI `native-build` 含む）<br>・CI `native-build` での Release ビルド検証（`build:android:release`, debug 署名フォールバック・本番 Keystore 未使用）<br>・`npm run check:expo-doctor`（重要イベント時） | **最小限 / 集約**<br>PR では変更対象のネイティブ境界に該当するブロックのみ確認（または APK 配布前確認へ集約） |
| **Tier 3**<br>実機不可分領域 / リリース・OTA 配信 | ① カメラ実撮影・プレビュー・EXIF/回転・権限の実機挙動<br>② MediaPipe 実推論・`.task` モデル更新<br>③ 署名済み Release APK 作成・実機導入<br>④ EAS Update 実配信・実機適用/ロールバック | ・該当フェーズの全機械検証ゲート（`npm run verify`、`build:android:release` または `update:check`） | **必須**<br>第 4 節の該当ブロック（A〜D）のみ実施し、第 5 節の形式で証跡記録 |

---

## 3. 自動化済みカバレッジ対応表（日常 PR 省略の根拠）

[docs/ux/user-flows.md](../ux/user-flows.md) の主要フローのうち、JS/TS ロジック・UI 状態遷移・サービス境界は既存の自動テストで検証されています。

| ユーザーフロー / 領域 | 自動テストで検証済みの範囲 | 主な検証スイート | 実機での確認が必要な残余リスク |
| :--- | :--- | :--- | :--- |
| **撮影レビュー・保存ワークフロー** | レビュー入力、手動保存ロック、AI 非ブロック、80m 近傍自炊判定、サムネ非同期生成、権限拒否誘導分岐 | `tests/CameraScreen.test.tsx`, `tests/CameraView.test.tsx`, `tests/useCameraCapture.test.ts`, `tests/useCameraPermission.test.ts`, `tests/captureSaveWorkflow.test.ts`, `tests/capturePhotoPersistence.test.ts` | 実機カメラセンサー・背面プレビュー維持・実メディアストア書き込み（ブロック A） |
| **AI 入力補助（3+1 モデル比較）** | 3+1 並行実行・状態遷移・`noteDraft` 保護/ロールバック・Gemini 単独再試行・比較ログ記録・JSONL 出力 | `tests/useMultiModelCaptureAssist*.test.ts`, `tests/multiModel*.test.ts`, `tests/mealInputAssist*.test.ts`, `tests/gemini*.test.ts`, `tests/aiComparison*.test.ts`, `tests/logSanitizer.test.ts` | MediaPipe Tasks Vision の Android 実機推論・メモリ/モデル読込（ブロック B） |
| **一覧・詳細・編集・削除・共有導線** | 日付グループ化、カーソルページネーション、前後遷移、編集モーダル、削除確認、X 共有ハッシュタグ・フォールバック | `tests/RecordsScreen.test.tsx`, `tests/MealDetailScreen.test.tsx`, `tests/useMealDetailEdit.test.ts`, `tests/MealService.test.ts`, `tests/mealShare.test.ts`, `tests/RootNavigator.test.tsx`, `tests/coreUserFlows.test.tsx` | OS 共有シートからの実アプリ連携（ブロック A） |
| **検索・統計・設定・バックアップ復元** | クエリ/フィルタ検索、再フォーカス更新、統計集計、AI 設定、ZIP エクスポート/復元検証・Zip Slip 拒否 | `tests/SearchScreen.test.tsx`, `tests/StatsScreen.test.tsx`, `tests/SettingsScreen*.test.tsx`, `tests/BackupService.test.ts`, `tests/backupSerializer.test.ts` | 大容量実データでの端末ストレージ挙動（必要時のみ） |
| **写真リサイズ・回転・EXIF** | 1600px リサイズ制御、フォールバック、EXIF 保持・日時/GPS 書き込み制御、回転後世代管理 | `tests/photoStorage.test.ts`, `tests/photoExif.test.ts`, `tests/mealPhotoRotation.test.ts`, `tests/mealThumbnail.test.ts`, `tests/photoLifecycle.test.ts` | 実機カメラ出力 JPEG の EXIF 互換性（ブロック A） |
| **Kotlin Native Support** | URI/パス解決、共有対象パッケージ収集、モデル解決・SHA-256・アトミックコピー、バッチ推論サポート | `android/app/src/test/java/com/tahosook/diningmemory/*Test.kt`（`npm run test:android` / CI `native-build` 実行） | JNI / Android Framework 実機統合（ブロック A・B） |
| **OTA 互換性・Dry-Run・ビルド設定** | `runtimeVersion` 整合、ネイティブ変更検出、lockfile パッケージ実体検査、base/HEAD fingerprint 不変、Hermes バンドル生成検証、リリースビルドラッパー検証（CI `native-build` および週次 `android-release-verify.yml` で R8・4モデル同梱・`assets/fingerprint`・`mapping.txt` 生成を debug 署名フォールバックで検証） | `tests/verifyOtaCompatibility.test.ts`, `tests/rehearseOtaUpdate.test.ts`, `tests/buildAndroidRelease.test.ts`, `tests/summarizeAndroidRelease.test.ts`, `tests/appConfig.test.ts`, `tests/buildInfo.test.ts` | 署名済み APK 実機更新・OTA 実機ダウンロード/再起動反映（ブロック C・D） |

---

## 4. 実機必須チェックリスト (Device-Required Checklist)

実機確認が必要な PR（Tier 2 / Tier 3）やリリース・OTA 公開時には、**該当するブロックのみ**を実施します。

### ブロック A: カメラ・撮影・保存・権限（実機必須）
対象: `expo-camera`, `expo-media-library`, `expo-image-picker`, `expo-location`, `src/media/`, `MealShareModule.kt`, 撮影画面ネイティブ境界の変更時。
- [ ] **カメラ権限フロー**: 未許可状態での説明表示→システム権限ダイアログ許可、および拒否時の設定画面誘導が実機で動作すること。
- [ ] **撮影レビューとプレビュー安定性**: 撮影後にレビュー画面へ遷移し、背面 `ExpoCameraView` 維持状態でプレビュー黒画面・フリーズが発生しないこと。
- [ ] **保存・EXIF・アルバム登録**: 保存後に端末アルバム（`Pictures / Dining Memory`）とアプリ内一覧（Records）の両方に写真が反映され、向き・EXIF（権限許可時のみ GPS）が破損していないこと。
- [ ] **詳細・共有導線**: 記録詳細を開き、X 共有アクションから OS 共有シートが正常に起動すること（投稿完了までは不要）。

### ブロック B: MediaPipe オンデバイス実推論（実機必須）
対象: `MediaPipeMealInputAssist*.kt`, `android/app/src/main/assets/mediapipe/*`, `tasks-vision`, モデル管理・推論バッチ経路の変更時。
- [ ] **初回モデル自動シードと設定表示**: 同梱 4 `.task` ファイルが初回起動時に内部ストレージへシードされ、Settings の MediaPipe 状態が `利用可能` と表示されること。
- [ ] **撮影レビュー自動 3 モデル比較**: 撮影後のレビュー画面でローカル 3 モデルが自動実行され、クラッシュ・OOM なく候補表示と採用／「どれも選ばない」が動作し、推論中でも手動保存を妨げないこと。
- [ ] **詳細編集モーダル手動比較**: 保存済み記録の編集モーダルから比較ボタンを実行し、既存の手入力値を上書きせず比較結果が提示されること。
- [ ] **任意クラウド Gemini 併用（変更該当時のみ）**: テスト用 API キー登録時（確認後に削除）に経過秒表示・並行比較・エラー時単独再試行が動作し、オフライン時でもローカル 3 モデルと手動保存が維持されること。

### ブロック C: 署名済み Release APK 作成・実機インストール（リリース時必須）
対象: ネイティブ変更・依存更新・SDK アップグレードに伴うローカル Release APK 更新時（詳細手順は [release-keystore-guidelines.md](release-keystore-guidelines.md) および [README.md](../../README.md#apk-ビルド) を参照）。
- [ ] **Keystore 安全確認**: キーストアおよびパスワードが Git 管理外であり、ビルドログにシークレットが出力されていないこと。
- [ ] **Release ビルドと実機上書きインストール**: `npm run release:android`（または `build:android:release` ＋ `install:android:release`）が成功し、既存データ（食事記録・写真・設定）を保持したまま上書きインストールできること。
- [ ] **Runtime Version / Fingerprint 一致**: 実機の「設定 > アプリ情報」の `Version`・`Runtime Version` が `artifacts/android-release/<timestamp>/build-info.txt` の `runtime_version` と一致し、`Update` が `Embedded (ビルド同梱)` であること。
- [ ] **R8 Mapping 保全**: `artifacts/android-release/<timestamp>/mapping/mapping.txt` が出力・保管されていること。

### ブロック D: EAS Update (OTA) 配信・実機適用・ロールバック（OTA 公開時必須）
対象: `npm run update:publish` による本番 OTA 配信時（公開手順・ロールバック手順は [eas-update-guidelines.md](eas-update-guidelines.md) を参照）。
- [ ] **配信前 fingerprint 突合**: `npm run update:check -- --expected-fingerprint <実機fingerprint>` が exit 0 で通過していること。
- [ ] **実機適用確認**: アプリ起動後のバックグラウンド更新（次回再起動）または「設定 > アプリ情報 > アプリの更新を確認」で更新が適用され、`Update` 表示が `OTA (<update-id 先頭8文字>)` へ変わること。
- [ ] **適用後スモークとロールバック判断**: 更新後の画面遷移（撮影・記録・検索・統計・設定）で白画面やクラッシュがないこと。異常時は直ちに [eas-update-guidelines.md](eas-update-guidelines.md#d-緊急ロールバック手順) でロールバックすること。

---

## 5. 実機確認の証跡記録フォーマット

### 自動投稿される PR 固定コメント（全 PR 共通）
同一リポジトリ PR では、CI の集約ジョブ `verification-summary`（`scripts/lib/build-verification-summary.cjs`）が、マーカー `<!-- dining-memory-verification-summary -->` を用いた **1 つの固定コメント** を自動更新します（fork PR では Step Summary のみ出力）。コメントには検証区分（Tier 0〜3）、実機確認要否、各ゲート結果、テスト件数（Jest / Python / Kotlin）、Release 検証結果、OTA リハーサル結果、Workflow Run / Artifact ダウンロードリンク（取得不可時は `取得不可` と明示）といった非機密メタデータのみが含まれます。
- **Tier 2 / Tier 3**: `> [!IMPORTANT]` バナーで該当ブロック（A〜D）と本チェックリストへのリンクを表示します。
- **Tier 0 / Tier 1**: 注意バナーは省略します（`static-analysis-summary` 未取得時は `> [!WARNING]` で手動確認を促します）。

### 手動の実機確認証跡（Tier 2 / Tier 3 のみ）
Tier 2 / Tier 3 で実機確認を実施した場合は、PR 本文の `### 客観的証拠 (Evidence)` または PR コメントに以下の形式で記録します。

> [!CAUTION]
> **プライバシー厳守**: 証跡には**写真、料理名・メモ内容、位置情報（緯度経度・地名）、生 AI 出力、Gemini API キー、端末固有識別子（シリアル番号等）を絶対に含めないでください**。

```markdown
### 実機確認証跡 (Device Verification Log)
- **Tier**: Tier 2 / Tier 3
- **実施ブロック**: ブロック A / B / C / D（実施したもののみ記載）
- **端末 / OS**: 例: Google Pixel 9a / Android 17
- **ビルド情報**: versionName `1.1.1` / commit `<7桁hash>` / runtime_version `<先頭8文字>`
- **結果**: Pass（特記事項があれば非機密の範囲で記載）
```
