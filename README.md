# Dining Memory App

食事やお酒の写真を撮影し、記録として端末内に保存するモバイルアプリです。  
撮った写真を料理名、場所、メモとあわせて残し、あとから一覧・検索・統計で振り返ることを目指しています。

## 今できること
- カメラで撮影し、内容を確認してから保存する
- 記録を一覧で見返し、詳細画面で大きい写真を確認する
- 記録詳細から編集・削除し、必要な写真だけ X 投稿に進める
- テキスト検索、料理ジャンル、場所フィルター、自炊フィルターで探す
- 保存済み記録の件数や傾向を簡単な統計で確認する

## ドキュメント案内

### あなた向けドキュメント
- [プロダクト概要](docs/product/overview.md): 何を作りたいか、誰のためのものか、将来どうしたいか
- [実装進捗](docs/product/progress.md): 今どこまでできているか、何が未実装か

### 実装向けドキュメント
- [コンテキストマップ](docs/engineering/context-map.md): task ごとに読むべき最小 context の索引
- [技術仕様](docs/architecture/tech-spec.md): current implementation と runtime assumptions
- [画面設計](docs/ux/screen-designs.md): current screen behavior
- [ユーザーフロー](docs/ux/user-flows.md): current implemented flows
- [DB設計](docs/domain/database-design.md): current schema and storage rules
- [実装規約](docs/engineering/coding-standards.md): coding rules
- [開発ワークフロー](docs/engineering/development-workflow.md): review and verification workflow
- [検証チェックリスト](docs/engineering/verification-checklist.md): 変更区分別の実機確認要否基準と実機必須チェックリスト正本
- [GitHub セキュリティ設定](docs/engineering/github-security-settings.md): CodeQL、Dependabot、Secret scanning、branch protection、Actions permissions の運用手順
- [リリース署名鍵ガイドライン](docs/engineering/release-keystore-guidelines.md): Android 本番リリース署名鍵の生成・保管・注入手順
- [EAS Update ガイドライン](docs/engineering/eas-update-guidelines.md): OTA (EAS Update) 緊急配信の運用基準、公開・ロールバック手順、互換性保護
- [依存関係管理ポリシー](docs/engineering/dependency-policy.md): 依存関係の4層分類、Expo SDK アップグレード手順、Dependabot 運用方針、ネイティブ互換性ゲート
- [MediaPipe システム概要](docs/engineering/mediapipe-overview.md): MediaPipe 食事分類システム全体の鳥瞰図、正本管理、開発者 Runbook
- [Golden Test Set v2 仕様](docs/engineering/golden-test-set-v2-specification.md): MediaPipe 食事分類 Golden Test Set v2 (106枚) の仕様と運用方法
- [食事画像ラベリング指針](docs/engineering/food-labeling-guidelines.md): MediaPipe 用ラベル設計と教師データ作成に向けた script 修整の判断ルール
- [MediaPipe ラベル改善ワークフロー](docs/engineering/mediapipe-labeling-workflow.md): 自動改善 loop の目的、guardrail、停止条件
- [MediaPipe データセット復元手順](docs/engineering/mediapipe-dataset-recovery.md): Git 管理外の MediaPipe データセット構成、外部保管方針、復元手順 Runbook
- [即時改善提案](docs/engineering/immediate-improvements.md): 今すぐ入れるべき改善案の整理

### ドキュメント入口
- [docs/index.md](docs/index.md): 誰がどの文書を読むかの案内板
- [AGENTS.md](AGENTS.md): AI エージェントの固定ルール
- [TASKS.md](TASKS.md): 現在見えている作業候補
- [PLANS.md](PLANS.md): 大きめ作業の短い実装方針

## プロジェクト構成

```text
dining-memory-app/
├── AGENTS.md
├── TASKS.md
├── PLANS.md
├── android/
├── docs/
│   ├── index.md
│   ├── product/
│   ├── architecture/
│   ├── domain/
│   ├── ux/
│   ├── engineering/
│   └── notes/
├── src/
├── assets/
├── tests/
└── README.md
```

## 開発環境セットアップ

### システム要件
- Node.js 26.x LTS 推奨
- Expo SDK 58.x
- Expo CLI（`npx expo` 推奨）
- iOS 開発: Xcode
- Android 開発: Android Studio（任意）

### 初期セットアップ
```bash
git clone https://github.com/tahosook/dining-memory-app.git
cd dining-memory-app
node --version
npm install
cp .env.example .env
npx expo start --dev-client
```

### 実行時前提
- React Native 0.88 系 / React 19.3 系を前提としています
- Expo SDK 58 の New Architecture は常時有効です
- Android Native プロジェクトは **Bare Workflow** として `android/` を Git 管理しています
  - `llama.rn`、MediaPipe Tasks Vision、カスタム Kotlin Native Module（`MealShareModule` 等）を直接保持しています
  - `npx expo prebuild --clean` は `MainApplication.kt` や `build.gradle` などのカスタム Native 実装を上書き・破壊するため、通常運用では実行しないでください（Expo SDK 更新時などは差分マージで追従します）
- Android の写真保存権限は `expo-media-library` プラグインで管理します
- `llama.rn` を使う local AI runtime は Expo Go ではなく dev build / native build 前提です

### Local AI Runtime
- local AI の current scope は meal input assist（撮影後および詳細編集時の入力補助）です
- Android ビルドでは MediaPipe static-image classifier（`mediapipe-static-image`）がデフォルトの推論ランタイムとして動作し、4 ファイル 3 モデル（`meal-input-assist.task`［標準・9クラス］、`universal_dining_23class.task`［汎用・23クラス］、`personal_main_dish.task` + `personal_side_dish.task`［わたし専用・主菜＋副菜ペア］）を初回起動時に同梱アセットから自動シードし、撮影後の確認画面（CaptureReview）では 3 モデルを自動実行・比較提示、詳細編集モーダル（MealEditModal）では明示操作で同じ 3 モデル比較を実行します（旧単一モデル経路および GGUF DL UI は撤去済み）
- 任意のクラウド AI 候補として、Settings で API キー登録＋有効化した場合のみ選択した Gemini / Gemma モデル（既定 `gemini-flash-lite-latest`）が EXIF 除去済み縮小写真で並行比較できます（API キーは `DiningMemoryGeminiConfig.db` に端末内保存され、`.env` の環境変数は使用しません）
- document picker や設定画面からの path 上書きは現在サポートしません
- デフォルトの MediaPipe ランタイムが利用可能な場合に Settings の AI 入力補助トグルを有効化できます
- review / 詳細編集の比較 UI は各モデル行のステータス（待機中 / 解析中 / Gemini は経過秒表示 / 結果要約 / エラー時再試行）と採用パネル・`noteDraft` 反映を表示します
- capture review 中も Android プレビュー安定性のため `ExpoCameraView` を不透明なバックドロップの背後でマウント維持し、前面に review overlay を表示します
- AI モデル比較ログ（JSONL 単体書き出し / 削除）および `__DEV__` 時の MediaPipe モデル確認は Settings 画面で行います

### 食事写真ラベリング CLI
MediaPipe static-image classifier 向けのラベル探索と教師データ化補助は、アプリ本体 UI とは別のローカル CLI として運用します。
責務、出力契約、打ち止めラインは [食事画像ラベリング指針](docs/engineering/food-labeling-guidelines.md) を、改善 loop の guardrail と停止条件は [MediaPipe ラベル改善ワークフロー](docs/engineering/mediapipe-labeling-workflow.md) を参照してください。

最小例:

```bash
python3 scripts/explore-food-labels.py --input-dir <photos> --output-dir <out> --model gemma4:e4b --limit 50 --timeout 180
```

```bash
python3 scripts/analyze-food-labels.py --input-path <label-output-dir> --output-dir <analysis-out> --top-n 20 --min-confidence 0.5
```

```bash
python3 scripts/build-review-gallery.py \
  --input-path <label-output-dir> \
  --output-html <analysis-out>/review_gallery.html \
  --image-root <photos>
```

`build-review-gallery.py` は既定で重点候補セクションのみを出力します。全件一覧や Review targets も見たい場合は `--include-all-records` / `--include-review-targets` を追加します。HTML 1 ファイルだけを別デバイスに渡す場合は `--embed-images` を追加します。

```bash
python3 scripts/compare_labeling_reports.py \
  --before-summary <before-report>/summary.json \
  --after-summary <after-report>/summary.json \
  --config config/mediapipe_labeling_goals.json
```

```bash
python3 scripts/mediapipe_labeling_loop.py \
  --input-dir <photos> \
  --config-path config/mediapipe_labeling_goals.json \
  --prompt-template prompts/mediapipe_labeling_implementer.txt \
  --state-path state/mediapipe_labeling_state.json \
  --runs-dir state/mediapipe_labeling_runs \
  --executor dry_run \
  --explore-limit 10
```

### 環境変数
```env
EXPO_PUBLIC_APP_NAME=Dining Memory
EXPO_PUBLIC_APP_VERSION=1.1.1
```

`.env.example` をテンプレートとして使い、`.env` はローカル専用ファイルとして扱います（任意の Gemini API キーはビルド時環境変数ではなくアプリ内「設定」画面から端末内 DB `DiningMemoryGeminiConfig.db` へ登録します）。

### 動作確認
- **日常の変更（ドキュメント・JS/TS・純粋 JS 依存）**: `npm run verify`（9 ゲート）および CI により検証し、定型的な実機確認は不要です。
- **実機確認が必要な変更（ネイティブ境界・カメラ・MediaPipe・署名 APK・OTA 配信）**: 正本 [検証チェックリスト](docs/engineering/verification-checklist.md) の該当ブロック（A〜D）のみを実施します。

## 検証の考え方
- ユニットテスト: 個別ロジックやサービス
- 統合テスト: 撮影から保存、表示までの一連フロー
- 自動テスト: Jest + React Native Testing Library
- ドキュメント整合性確認: `npm run check:docs`
- 詳細な検証ルールは [docs/engineering/development-workflow.md](docs/engineering/development-workflow.md) を参照

## APK ビルド
### 日常運用のリリースAPK
```bash
npm run build:android:release
```

このコマンドは `arm64-v8a` のみで作るので、私用端末に入れる日常運用に向いています。
出力には APK、`gradle-build.log`、`build-info.txt`、`output-metadata.json`、`sha256`、および R8 マッピング（`mapping/`）が含まれます。

> **Note**: リリース APK の署名設定
> - **keystore 未指定時**: 個人利用・ローカル検証用途として、自動的に debug 署名が使用されます。
> - **keystore 指定時**: `RELEASE_STORE_FILE`（および `RELEASE_STORE_PASSWORD`、`RELEASE_KEY_ALIAS`、`RELEASE_KEY_PASSWORD`）が設定されている場合は release 署名が適用されます。
> - **設定不備時**: keystore ファイルが存在しない場合や認証情報が不足している場合は、意図しない debug 署名への silent fallback を防ぐため**必ず build failure**となります。
> - keystore や秘密鍵は Git に含めません。

### 全 ABI のリリースAPK
```bash
npm run build:android:release:full
```

こちらは `armeabi-v7a` も含むフルビルドです。端末幅広めの確認や、配布前の最終確認に使います。

### 開発用デバッグAPK
```bash
npm run build:android:debug
```

debug は ABI 制限をかけず、エミュレータや別端末での確認にも回しやすいようにしています。

### 直接 Gradle を触る切り分け
```bash
npm run android:gradle -- assembleRelease --stacktrace
```

`android/` に入って低レベルに確認したい時だけ使う手順です。`build:android:*` はこの切り分けより上の、日常運用向けの入口として扱います。

### 端末へのインストール
```bash
npm run install:android:release
```

✅ どちらも一度端末にインストールすれば USB ケーブル不要で単体で動作します。開発サーバーなしでも全機能が利用可能です。

## OTA アップデート（EAS Update）
JS/TS のみの修正や文言・スタイル修正は、160MB の APK を再ビルド・再インストールすることなく、EAS Update（無料枠 1,000 MAU / 月）経由で OTA 配信できます。
詳細な運用基準やロールバック手順は [EAS Update ガイドライン](docs/engineering/eas-update-guidelines.md) を参照してください。

### 配信前チェック / リハーサル
```bash
npm run update:check
# Stage 1 Dry-Run（互換性 + base/HEAD fingerprint 不変 + Android Hermes バンドル生成、無配信）
npm run update:rehearse
```
※ `runtimeVersion: { "policy": "fingerprint" }`（`strings.xml` は `file:fingerprint`）および `scripts/lib/check-native-changes.cjs` により、ネイティブコード（`android/`）、設定ファイル（`app.json`, `app.config.*`, `babel.config.*`, `metro.config.*`, `eas.json`, `fingerprint.config.*`, `.fingerprintignore`）、または `package.json` / `package-lock.json` 内のネイティブ影響パッケージ変更・判定不能な依存変更（`node_modules` 不在等）・`--expected-fingerprint` 不一致がある場合は fail-closed で配信がブロックされます（純粋 JS パッケージのみの更新は通過します）。

### アップデート公開
```bash
npm run update:publish -- --message "Fix: 食事詳細画面のメモ下書きプレビュー修正"
```
端末側では次回起動時にバックグラウンドで自動適用されるほか、「設定」画面 ＞「アプリ情報」セクションの「アプリの更新を確認」ボタンから即座に適用することも可能です。
