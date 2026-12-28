# EAS Update (expo-updates) 運用ガイドライン

## 1. 目的と基本原則

本ドキュメントは、`dining-memory-app` における EAS Update（`expo-updates`）を用いた OTA（Over-The-Air）アップデートの運用基準、公開手順、ロールバック手順、およびネイティブ互換性の境界を定めた運用ガイドラインです。

### 基本方針
1. **無料プラン（Free Plan）の範囲内での完結**:
   - EAS Update の無料枠（1,000 MAU / 月）内で運用します。有料プランへの加入やクレジットカード登録は行いません。
   - 頻繁な日常リリースではなく、「軽微な JS の不具合修正」「文言や UI の緊急修正」に限定して利用します。
2. **ローカルビルド体制の維持 (EAS Build 非利用)**:
   - APK のビルドは従来どおりローカル環境（`npm run release:android` / Gradle）で行います。EAS Build は導入しません。
3. **ネイティブ互換性の物理的保護 (Strict Compatibility Boundary)**:
   - ネイティブ変更を伴う更新を OTA で配信することは事故・クラッシュの最大原因となります。
   - `app.json` の `runtimeVersion: { "policy": "fingerprint" }`、`strings.xml` の `file:fingerprint` による APK 内 `assets/fingerprint` 自動生成、および `scripts/verify-ota-compatibility.sh` による配信前検査を義務付けます。

---

## 2. OTA 配信可否の線引き基準 (Compatibility Boundary)

EAS Update は JavaScript / TypeScript コードおよび Metro がバンドルする静的アセットのみを更新できます。ネイティブバイナリ（Java / Kotlin / C++ / AndroidManifest / ProGuard）やネイティブリンク依存の更新はできません。

| 変更対象 | OTA 配信の可否 | 必要な対応 |
| :--- | :---: | :--- |
| **画面コンポーネント・UI 調整** (`src/screens/*`, `src/components/*`) | ✅ **可** | `npm run update:publish` |
| **ビジネスロジック・バグ修正** (`src/database/*`, `src/utils/*`) | ✅ **可** | `npm run update:publish` |
| **文言・定数・スタイル修正** (`src/constants/*`, `src/components/*`) | ✅ **可** | `npm run update:publish` |
| **純粋 JS ライブラリの追加・更新** (`piexifjs` など) | ✅ **可** | `npm run update:publish` |
| **ネイティブ依存の追加・変更** (`expo-*`, `react-native-*`, `llama.rn`) | ❌ **不可** | fingerprint 自動更新 ＋ APK ローカル再ビルド（[バージョン運用ルール](#6-アプリバージョン運用ルール-versioning-policy)に従いアプリバージョン更新） |
| **Android 設定変更** (`android/*`, `AndroidManifest.xml`, `build.gradle`) | ❌ **不可** | fingerprint 自動更新 ＋ APK ローカル再ビルド（アプリバージョン更新要否判定） |
| **Expo SDK バージョンアップ** | ❌ **不可** | fingerprint 自動更新 ＋ APK ローカル再ビルド（アプリバージョン更新） |
| **ビルド設定・ネイティブ構成** (`app.json`, `app.config.js`, `babel.config.js`, `metro.config.js`, `eas.json`, `fingerprint.config.js`) | ❌ **不可** | fingerprint 自動更新 ＋ APK ローカル再ビルド（アプリバージョン更新要否判定） |
| **AI モデルファイル更新** (`assets/mediapipe/*.task`) | ❌ **不可** | APK 同梱アセットまたはリモートモデル配布パイプライン |

> [!WARNING]
> ネイティブコードやネイティブライブラリの変更を含むコミットに対して OTA 更新を公開した場合、端末側の古いネイティブ実装と新しい JS コードが衝突してアプリがクラッシュします。必ず事前に `npm run update:check` を実行してください。

---

## 3. 安全機構のアーキテクチャ (Safety Architecture)

```mermaid
flowchart TD
    subgraph LocalBuild ["ローカルビルド (APK 生成)"]
        AppJson["app.json\nruntimeVersion: { policy: fingerprint }"]
        StringsXml["strings.xml\nexpo_runtime_version: file:fingerprint"]
        Manifest["AndroidManifest.xml\nchannel: production\nruntimeVersion: @string/expo_runtime_version"]
        GradleVerify["Gradle Task\nverifyReleaseExpoUpdatesConfig\n+ createReleaseUpdatesResources (assets/fingerprint)"]
        
        AppJson --> GradleVerify
        StringsXml --> GradleVerify
        Manifest --> GradleVerify
        GradleVerify --> APK["Release APK (160MB)\n(Embedded Bundle)"]
    end

    subgraph OTAPublish ["OTA 配信 (EAS Update)"]
        GitCommit["Git Commit (JS/TS 差分)"]
        GateScript["verify-ota-compatibility.sh\n(差分検査 & ネイティブ遮断)"]
        EASCLI["eas update --branch production --platform android\n(EAS Update Cloud)"]
        
        GitCommit --> GateScript
        GateScript -- "適合 (No Native Changes)" --> EASCLI
        GateScript -- "不適合 (Native Changed)" --> Block["配信ブロック\n(要ローカルビルド案内)"]
    end

    subgraph ClientDevice ["実機クライアント (Android 端末)"]
        APK -.-> AppLaunch["アプリ起動 (Embedded Bundle)"]
        AppLaunch --> AutoCheck["バックグラウンド更新確認\n(fallbackToCacheTimeout: 0)"]
        EASCLI -.-> AutoCheck
        AutoCheck --> Download["新 JS バンドルダウンロード\n(次回起動時に適用)"]
        SettingsUI["設定画面 > アプリ情報\n[手動更新確認ボタン]"] --> ManualCheck["即座に確認 & 反映"]
        EASCLI -.-> ManualCheck
    end
```

### 1. `runtimeVersion` の同期保証（`fingerprint` 方式）
Bare Workflow の Android アプリでは、ネイティブ側の Kotlin コード（`UpdatesConfiguration.kt`）が `AndroidManifest.xml` および `strings.xml` から `runtimeVersion` を読み取ります。
- `app.json` の `expo.runtimeVersion`: `{ "policy": "fingerprint" }`
- `android/app/src/main/res/values/strings.xml` の `expo_runtime_version`: `file:fingerprint`（`UpdatesConfiguration` が APK 内 `assets/fingerprint` を読み込むセンチネル値）
- `fingerprint.config.js`: `app.config.js` が毎回注入する `extra.commitHash` / `extra.buildDate`・`package.json` の `scripts`・ローカル環境にのみ存在する `ggml-hexagon` / `local.properties` を計算対象から除外し、純粋 JS 変更で fingerprint が不変のまま保たれる決定論性を保証します。同梱 MediaPipe モデル（`android/app/src/main/assets/mediapipe/*.task`）は生ファイル走査を除外する代わりに `scripts/lib/mediapipe-fingerprint-source.cjs` 経由で実ファイルの SHA-256（未配置のクリーン環境ではリリース固定 SHA-256 フォールバック）を `extraSources` に組み込み、モデル差し替えで fingerprint が更新されつつローカル有無による揺れを防止します。
- Gradle ビルド時は autolink 済みの `expo-updates-gradle-plugin`（`createReleaseUpdatesResources` / `createDebugUpdatesResources`）が `assets/fingerprint` を自動生成し、リリースビルドでは `verifyReleaseExpoUpdatesConfig` と `scripts/build-android-release.sh` が `policy == "fingerprint"`・`file:fingerprint`・APK 内 `assets/fingerprint` の一致を検証して `build-info.txt` の `runtime_version` に記録します。不一致がある場合はビルドを機械的にブロックします。

### 2. チャンネルと Bare Workflow 設定
- EAS Build を介さないローカルビルドでは、`AndroidManifest.xml` に以下の meta-data を明示設定しています：
  - `expo.modules.updates.ENABLED`: `true`
  - `expo.modules.updates.EXPO_UPDATE_URL`: `https://u.expo.dev/8cf86ba7-bcbd-4c21-bc72-a0d1ac504743`
  - `expo.modules.updates.EXPO_RUNTIME_VERSION`: `@string/expo_runtime_version`
  - `expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY`: `{"expo-channel-name":"production"}`
- `fallbackToCacheTimeout: 0`（app.json）: アプリ起動時のネットワーク待機によるブラックアウトや遅延を防ぎ、内蔵バンドルですぐに画面を表示した上でバックグラウンドで新バンドルをフェッチします。

---

## 4. 運用 Runbook

### A. 公開前チェック・OTA リハーサル（2 段階）

#### Stage 1: 自動 / ローカル Dry-Run リハーサル（無配信・MAU 消費 0）
Expo アカウントログインや `production` チャンネルへの配信を伴わずに、互換性・fingerprint 不変性・本番同等バンドル生成までを一括検証します。

```bash
# 1. リポジトリの標準検証を通過していることを確認
npm run verify:quick

# 2. OTA 互換性チェックのみを実行する場合
npm run update:check

# 3. Stage 1 Dry-Run リハーサル（互換性 + base/HEAD fingerprint 不変 + Android Hermes バンドル生成）
npm run update:rehearse

# 実機 APK の fingerprint と一致するか強制確認し、JSON サマリを保存する場合
npm run update:rehearse -- --expected-fingerprint <実機fingerprint> --summary-json /tmp/ota-rehearsal-summary.json
```

- CI（`native-build` ジョブ）では、非 docs-only かつネイティブ変更のない PR（日常の JS/TS・純粋 JS 依存 PR）で `npm run update:rehearse` が自動実行され、サマリ JSON（`ota-rehearsal-summary`）が Artifact として 14 日間保存されます。ネイティブ変更 PR では「OTA 非対象・APK 再ビルド要」としてスキップされます（失敗しません）。
- `update:rehearse` は一時ディレクトリにのみ `expo export --platform android` 出力および比較用 detached worktree を作成し、終了時に必ず削除します。

#### Stage 2: EAS ステージング事前確認（任意・OTA 公開オペレーション時のみ）
`production` チャンネルへ公開する前に EAS サーバー上でのマニフェスト／`runtimeVersion` 解決を確認したい場合のみ、既存の `preview` ブランチ（[eas.json](../../eas.json) 定義）へ非本番アップロードしてリハーサルできます。

```bash
# 本番端末（expo-channel-name: "production"）へは配信されない
OTA_EXPECTED_FINGERPRINT=<実機fingerprint> npm run update:check -- --expected-fingerprint <実機fingerprint>
npx --yes eas-cli update --branch preview --platform android --message "Rehearsal: <概要>"
```

> [!NOTE]
> `AndroidManifest.xml` の `expo-channel-name: "production"` は変更しません（現行 APK の fingerprint を維持するため）。Free Plan の枠を意識し、Stage 2 はリリース前や大規模 JS 修正時の任意確認に留めてください。

`update:check`（および `update:rehearse` の互換性ゲート）は以下の項目を検証します：
1. 作業ツリーに未コミットの変更がないこと（コミット必須）。
2. `app.json`（`runtimeVersion: { "policy": "fingerprint" }`）と `strings.xml`（`file:fingerprint`）の整合が取れていること。
3. `scripts/lib/resolve-android-fingerprint.cjs`（`expo-updates` 本体）により現行 Android fingerprint を算出し、`--expected-fingerprint <hash>`（または `OTA_EXPECTED_FINGERPRINT`）指定時は実機 APK の fingerprint と完全一致すること。
4. 基準コミット（`--base <ref>` 未指定時はブランチ上なら `origin/main`、`main` 上なら `HEAD~1`）との差分について、`scripts/lib/check-native-changes.cjs`（CI `native-build` 判定と共用）で以下を検査すること：
   - `android/`、`app.json`、`app.config.*`、`babel.config.*`、`metro.config.*`、`eas.json`、`fingerprint.config.*`、`.fingerprintignore` の変更がないこと。
   - `package.json` / `package-lock.json` に変更がある場合、依存スコープ（`dependencies` / `devDependencies` / `optionalDependencies`）にかかわらず、変更された各パッケージが Tier 1 ネイティブ依存・ネイティブビルド／CLI／Gradle ツール群に該当せず、かつ **`node_modules` 実体検査でバージョン一致かつネイティブ要素（`android/`・`expo-module.config.json`・`react-native.config.*`・`*.podspec`・`codegenConfig`・`app.plugin.*`・`binding.gyp`・`hasInstallScript`）を含まないこと**（プラットフォーム条件外の optional 依存を除き、判定不能時や削除時は原則 fail-closed で該当パッケージ名と理由を表示して遮断。例外として、`scripts/lib/check-native-changes.cjs` の明示的 allowlist `REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES`（初期登録: `use-sync-external-store`）に含まれる既知の純粋 JS パッケージで、推移的依存かつ `hasInstallScript !== true`・`link !== true`・非 Tier 1・非ビルドツールをすべて満たす削除のみ通過させる。今後の allowlist 追加は、対象パッケージが純粋 JS である根拠を PR 本文に明記することを必須条件とする）。

### B. OTA アップデートの公開（および fingerprint 移行／APK 更新時の手順）
#### 初回／ネイティブ更新後の APK ビルド〜初回 OTA 配信順序
1. **APK 再ビルド＆再インストール**: 最新 `main` で `npm run release:android` を実行し、`artifacts/android-release/<timestamp>/build-info.txt` の `runtime_version`（40 文字 fingerprint ハッシュ）を確認する。
2. **実機確認**: [verification-checklist.md](verification-checklist.md) ブロック C に従い、実機で「設定 > アプリ情報」の `Runtime Version` が手順 1 の fingerprint、`Update` が `Embedded (ビルド同梱)` であることを確認する。
3. **OTA 公開**: 以降の JS 修正コミットで実機 fingerprint との一致確認付きで配信する。

```bash
# 実機 APK の fingerprint と一致するか事前確認（任意）
npm run update:check -- --expected-fingerprint <実機fingerprint>

# メッセージを添えて公開（OTA_EXPECTED_FINGERPRINT で実機一致を強制可能）
OTA_EXPECTED_FINGERPRINT=<実機fingerprint> npm run update:publish -- --environment production --message "Fix: 食事詳細画面のメモ下書きプレビュー表示不具合"
```

> [!NOTE]
> 初回実行時に `eas-cli` の Expo アカウントログインが求められる場合があります。

### C. 実機での確認
実機での OTA 適用確認項目（自動／手動更新・`Update` 表示切替・適用後スモーク）は正本 [verification-checklist.md](verification-checklist.md) ブロック D を参照してください。
1. **自動適用**: アプリを起動するとバックグラウンドで更新がダウンロードされ、次回のアプリ再起動時に適用されます。
2. **手動適用**: アプリの「設定」画面 ＞「アプリ情報」セクションにある **「アプリの更新を確認」** ボタンをタップすると、即座に更新の有無を確認・適用できます。更新が適用されると、Update 行の表示が `Embedded (ビルド同梱)` から `OTA (<update-id 先頭8文字>)` に変化します。

### D. 緊急ロールバック手順
万が一、配信した OTA アップデートに不具合が見つかった場合の対処法です。

#### 方法 1: 正常な過去コミットからの再配信（推奨）
Git 上で問題のない直前のコミットに戻り、その状態から OTA アップデートを上書き配信します。
```bash
git checkout <good-commit-hash>
npm run update:check -- --allow-dirty
npx eas update --branch production --platform android --message "Rollback: revert to <good-commit-hash>"
git checkout main
```

#### 方法 2: EAS CLI の `re-publish` を利用
過去に公開された正常な Update ID を特定し、それを再度アクティブにします。
```bash
# 過去のアップデート一覧を確認
npx eas update:list

# 正常だった Update ID を再公開
npx eas update:re-publish --group <good-group-id>
```

---

## 5. Free Plan（無料枠）運用ルール

EAS Update の Free Plan は **月間 1,000 MAU** の配信枠が提供されています。
本アプリは個人開発および限られたユーザー向けのテスト運用であるため、通常運用では 1,000 MAU を超過することはありませんが、以下の運用原則を遵守してください：

1. **不用意な連続配信の防止**:
   - 1行の微修正ごとに何度も `update:publish` を叩かないこと。
   - PR がマージされ、検証が完了した単位でまとめて配信すること。
2. **チャンネルの乱立防止**:
   - 原則として `production` チャンネルのみを使用します。
   - 開発時のホットリロードは `npx expo start --dev-client` / Metro Dev Server（ローカル dev build）で行い、EAS Update を開発中のプレビュー用途で常用しないこと（`llama.rn` / MediaPipe 等のネイティブモジュールを含むため Expo Go は非対応）。

---

## 6. アプリバージョン運用ルール (Versioning Policy)

`runtimeVersion` が `fingerprint` により自動管理される一方、ユーザー向け表示バージョン（`app.json` `expo.version`、`package.json` / `package-lock.json` `version`、`android/app/build.gradle` `versionName`）は以下の固定ルールで運用します。

1. **バージョンを上げる条件（APK 再ビルド時のみ）**:
   - **APK 再ビルドが必要な変更**（ネイティブコード・ネイティブ設定変更、ネイティブ影響のある依存更新、Expo SDK 更新等）を含む PR のときだけバージョンを上げます。
   - **JS/TS・ドキュメント・純粋 JS 依存のみの変更（OTA 配信対象）ではバージョンを上げません（据え置き）**。
2. **上げ幅（SemVer 運用）**:
   - **大きな機能追加**（新しい画面が増える、使い方の流れが変わる）および **リファクタリング**: **真ん中（minor: `x.Y.0`）を上げ、末尾（patch）は `0` に戻す**（例: `1.0.0` → `1.1.0`、`1.1.3` → `1.2.0`）。
   - **小さな機能追加・不具合修正・小さな調整**: **末尾（patch: `x.y.Z`）を上げる**（例: `1.1.0` → `1.1.1`）。
3. **リリース履歴（`CHANGELOG.md`）の追記**:
   - **真ん中（minor: `x.Y.0`）を上げるときは、その PR で [CHANGELOG.md](../../CHANGELOG.md) に前の真ん中バージョン期間の変更を数行（1期間あたり数行まで）でまとめて追記します**。各区切り・主な変更には時期の日付（年月、大きな節目は年月日）を付けます。末尾（patch）だけのアップでは追記しません。
4. **PR 本文への必須記載**:
   - すべての PR 本文でバージョンの扱いを明記します（上げた場合は「旧→新」と理由、上げない場合は据え置き理由）。
   - 今後の PR では AI エージェント・実装担当がこのルールに従って自ら判断し、更新（および必要時の `CHANGELOG.md` 追記）または据え置きを実施します。
