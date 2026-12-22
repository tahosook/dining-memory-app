# Technical Specification

## Meta
- Purpose: describe the current app architecture and runtime assumptions.
- Audience: engineers implementing or reviewing app behavior.
- Update trigger: dependency changes, architecture changes, or runtime policy changes.
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/domain/database-design.md](../domain/database-design.md)

## Current Stack
- Expo SDK 58 on React Native 0.88 / React 19.3
- TypeScript 6.0.x
- Android Bare Workflow (`android/` is tracked in Git with custom Kotlin modules, MediaPipe, llama.rn)
- Local SQLite storage with a lightweight in-memory fallback for web and tests
- React Navigation bottom tabs
- Expo Camera, expo-image-picker, expo-file-system, expo-location, expo-media-library, expo-updates, and related native modules

## Architecture Principles
- Offline-first by default.
- Keep capture, storage, search, and presentation separated.
- Prefer local processing and local persistence for user data.
- Preserve clear boundaries between UI, hooks, navigation, and database services.
- Keep pure meal-domain logic in small helpers separate from DB access.
- Keep photo file persistence and EXIF handling behind the media boundary.
- Keep AI runtime capability checks explicit so unavailable local runtimes stay visible instead of being hidden behind silent fallbacks.

## App Shape
- `Camera` for capture and immediate save flow.
- Camera は撮影に加えて写真ライブラリからの 1 枚選択も受け付けるが、review/save は同一パイプラインへ合流する。
- `Records` for browsing and editing saved meals.
- `Search` for text and filter-based retrieval.
- `Stats` for analysis and future insight features.
- `Settings` for data, privacy, and app controls.
- `MealDetail` is a root stack route above the tab shell so Records and Search can open the same detail screen without changing tabs unnecessarily.

## Runtime Assumptions
- Local development uses Node.js 26.x LTS as the recommended runtime; CI currently runs Node.js 26.x.
- Expo SDK 58 keeps the New Architecture enabled at all times.
- Android uses Bare Workflow where `android/` is git-tracked. `npx expo prebuild --clean` is prohibited in normal operation to preserve custom native modules (`MealShare*`, `MediaPipe*`) and build configurations. When updating Expo SDK or native dependencies, generate prebuild outputs into a separate workspace and manually merge necessary diffs into `android/`.
- iOS native builds target iOS 16.4 or newer.
- App data lives primarily on the device.
- Captured photos are resized and compressed before save: native resize is performed first to limit maximum longest edge to 1600px (mode: 'contain', onlyScaleDown: true) with JPEG quality 80%, preserving aspect ratio. If native resize fails, save safely falls back to direct original copy without dropping user data.
- Final saved JPEG keeps available source EXIF when possible and adds save-time EXIF updates such as capture timestamp and app `Software` via a shared JS-only EXIF writer executed on the downsized file before finalizing the app-local copy.
- Photo file naming, stable app-local copy creation, native resize/compression with fallback, save-time EXIF updates, Android album registration, and temp-file cleanup are owned by `src/media/` helpers and called from capture/detail workflows.
- On Android, captured photos keep an app-local stable file for in-app display and are also added to a dedicated `Pictures / Dining Memory` album so future backup targeting stays possible without mixing unrelated media.
- On Android, capture review save verifies photo-library permission immediately before persistence and routes denied states to system settings guidance.
- On iOS and web, saved photos continue using app-local stable paths.
- For list display performance, `photo_path` is the authoritative source of truth for the photo (1600px, JPEG 80%), while `photo_thumbnail_path` is treated strictly as an expendable derived cache (max 320x320, JPEG 70%). Thumbnails are generated asynchronously after Meal creation or lazily backfilled during list display, saved to an app-local stable path (`${photo_path}-thumb.jpg`), and tracked via `photo_thumbnail_path`. Thumbnail generation is scoped per photo generation (`mealId:photoPath`) rather than meal ID alone, preventing race conditions where rotation requests could be deduped against stale in-flight tasks. When a photo is rotated, the newly rotated photo becomes the current photo generation, `photo_thumbnail_path` is explicitly reset to null in SQLite, and a 320px thumbnail is requested for the new photo generation. In-flight thumbnail generations for previous photo generations are discarded upon completion via optimistic concurrency checks (`WHERE id = ? AND photo_path = ? AND is_deleted = 0`) and cleaned up, guaranteeing high-resolution main photos are never reused as thumbnails and the current photo generation always gets a matching thumbnail. To prevent race conditions where source files disappear while in-flight thumbnail tasks are reading them, previous main photo and thumbnail files are not deleted immediately during rotation; unreferenced orphan file detection and reclamation are handled by the dedicated storage lifecycle management (`src/media/photoLifecycle.ts`, #88): DB-referenced photos (including soft-deleted meals) and in-flight thumbnail task paths are protected from deletion; unreferenced orphan meal photos and thumbnails in `documentDirectory` are safely detected and reclaimed without race conditions, and strict path safety boundaries ensure SQLite databases, AI models, and non-photo files are never deleted. Orphan cleanup is executed after successful backup restore and on clear-all requests. Thumbnails do not require EXIF or MediaLibrary registration, and failures preserve the original photo and meal creation without blocking save or list rendering.

- AI 入力補助は、capture review（カメラ撮影および写真ライブラリ選択後）では AI 入力補助が有効な場合に 3 つの MediaPipe 分類モデル（`cooking_method_9class` / `universal_dining_23class` / `personal_dual_dish`）をバックグラウンドで常時自動実行して比較提示し、saved record の detail edit modal でもユーザーの明示的なボタン操作（オンデマンド実行）で同じ 3 モデル比較を実行する。current default runtime は MediaPipe の静的画像パス（`mediapipe-static-image`）のみであり、旧単一モデル経路および GGUF（`llama.rn`）プロバイダ/UI は撤去済み（`package.json` の `llama.rn` 依存のみ OTA 互換維持のため残置）。
- `src/ai/mealInputAssist/` に meal input assist のランタイム判定・バッチ推論・正規化・任意 Gemini プロバイダを集約する。
- ready な runtime と unavailable / noop helper は明確に分け、production path の default fallback に noop provider を使わない。
- Search は current text/filter path だけを使い、semantic search は current scope に含めない。
- MealService keeps the public create/search/update/delete/statistics API, while pure default-name, nearby-location, search-filter, recency-sort, row-normalization, and statistics helpers live under `src/domain/meals/`.
- MediaPipe custom food classifier 向けの static-image path（Android native bridge + 同梱モデル自動シード）が current default runtime（`mediapipe-static-image`）として接続済みである。Android native bridge（`MediaPipeMealInputAssistModule`）は 4 つの `.task` モデルファイル（`meal-input-assist.task`, `universal_dining_23class.task`, `personal_main_dish.task`, `personal_side_dish.task`）の `ImageClassifier` インスタンスを同時にキャッシュ保持し、1 回の Bitmap デコードで複数モデルを順次推論するバッチ API（`classifyStaticImageWithModels`）およびカメラ待機中の事前ロード補助（`prewarmModels`）を備える。
- MediaPipe static-image path は分類結果を provider contract へ正規化して Review / 詳細編集 UI へ提示する。capture review および detail edit modal ではローカル 3 モデル（および任意設定時は 4 番目のクラウド Gemini/Gemma 候補）の結果をモデル名常時明示で並べて比較提示し、ユーザーが 1 モデルを採用（または「どれも選ばない」を選択）できる。採用モデルの料理名・ジャンルをフォームへ反映するほか、全 4 候補（単一分類 9 クラス / 23 クラス・わたし専用ペア・Gemini/Gemma）で生成する `noteDraft` をメモ欄へ自動入力する（ユーザーが手入力・編集済みの各欄および detail edit modal の既存値は自動上書きから保護し、未編集の AI 反映分のみモデル切替や不採用時に直前値へ復元・ロールバックし、既存メモには末尾追記の明示導線を提供する）。保存時の `meals` テーブルへの persistent AI metadata は引き続き thin に保つ。
- meal input assist は captured original をそのまま渡さず、AI 解析前に一時的な downsized JPEG を 1 回だけ作って 3 モデル推論で共有し、終了後に削除して初回推論までの待ち時間と memory pressure を抑える。推論中・一部または全モデルの未導入・失敗時でも手入力および保存・キャンセルは一切ブロックしない。
- capture review では Android カメラプレビュー安定性のため `<ExpoCameraView>` をアンマウントせず背面マウントしたまま維持し、不透明なバックドロップと review overlay で前面を覆う。
- capture review / detail edit modal の比較 UI（`MultiModelAssistSection`）は、各モデル行ごとに状態（`待機中` / `解析中...` / Gemini 行は `解析中... (N秒)` 経過秒表示 / `未導入（設定画面で取得）` / 結果要約 / エラー時メッセージ）を表示し、Gemini 失敗時のみ他モデル結果を維持したまま行内の「再試行」ボタンで Gemini 単独リトライを実行できる。
- meal input assist の real runtime 条件を満たさない build では `runtime_unavailable` / `model_unavailable` / `unsupported_architecture` を返し、AI UI の disabled reason を維持する。
- MediaPipe モデル（同梱アセットの初回自動シード + `__DEV__` 向け開発者セクションからの取得・削除）の配布 URL や SHA-256 は TypeScript config（`modelConfig.ts`）で固定管理する。
- Settings は旧単一モデル選択設定キーに依存せず、Android native bridge とローカル 3 モデルのうち 1 つ以上の利用可否（`getMediaPipeMultiModelAvailability`）に応じて `確認中 / 利用可能 / 未準備` バッジと `AI入力補助を使う` トグル（および `__DEV__` 時の `MediaPipeDevSection`）を表示する。クラウド AI トグルの有効条件もメインの `AI入力補助を使う` 状態と連動させ、モデル選択および比較ログ管理は既定折りたたみの状態サマリー中心 UI とする。
- local AI model の document picker や user-configurable path は current scope に入れず、app-local fixed path だけを前提にする。
- Android first で runtime readiness を詰めるが、shared code path の範囲では iOS でも同じ status 表示 contract を維持する。
- Cloud use is optional (default OFF) and never blocks the local 3-model baseline. When the user explicitly registers a Gemini API key and enables the cloud candidate in Settings (`DiningMemoryGeminiConfig.db`), capture review and the detail edit modal can additionally query `generativelanguage.googleapis.com` (`x-goog-api-key` header) in parallel with local inference using an EXIF-stripped (`keepMeta: false`) downsized JPEG (`max 768px`, `quality 70`, `GEMINI_API_TIMEOUT_MS = 60_000`, `GEMINI_MAX_OUTPUT_TOKENS = 2048`, `GEMINI_NOTE_DRAFT_MAX_LENGTH = 120`) and a blind structured JSON prompt (no hand-entered meal name, notes, location, or local predictions sent). Settings supports 5 presets (`gemini-flash-lite-latest` [default], `gemini-flash-latest`, `gemini-4-hydrogen`, `gemini-helium`, `gemma-4-31b-it`) plus custom model ID input; `thinkingConfig: { thinkingLevel: 'low' }` is attached only on supported Gemini models (`supportsGeminiThinkingConfig`, omitted for Gemma, legacy Gemini, and unverified custom/alias IDs including `gemini-helium`). Results surface as an optional 4th candidate (`gemini_flash_lite`, including `mealNames`, `cuisineType`, and concise `noteDraft`) without delaying local 3-model display, and offline/error/timeout skips only the Gemini row while offering an inline Gemini-only retry action.
- Database schema versioning should stay explicit and small.
- UI should remain usable on both iOS and Android without platform-specific forks unless necessary.
- Search, records, and stats should refresh when a tab regains focus so the capture flow never leaves stale data on screen.
- 内部バックアップ・復元（Issue #63）は、大容量写真によるメモリ圧迫を避けるためネイティブストリーミング ZIP 圧縮・解凍（`react-native-zip-archive`）を採用し、OS 共有シート（`expo-sharing`）およびファイル選択（`expo-document-picker`）を介して端末ローカルで完結する。復元時は一時ディレクトリでのマニフェスト・データ・写真ファイルの完全検証を行い、ユーザー確認後にのみ SQLite トランザクションで既存データを置換する。
- EAS Update（`expo-updates` / Issue #52）は、JS/TS のみの緊急修正を 160MB の APK 再ビルド・再インストールなしに OTA 配信するために導入する。ビルドはローカル Gradle（EAS Build 非利用）を維持し、EAS Update Free Plan（月間 1,000 MAU 枠）内で運用する。Bare Workflow 環境でのネイティブ互換性保護のため、`app.json` で `runtimeVersion: { "policy": "fingerprint" }`・`strings.xml` で `file:fingerprint`・`fingerprint.config.js` で決定論的除外設定を用い、APK 内 `assets/fingerprint` と `eas update` 算出値の一致保証、`scripts/verify-ota-compatibility.sh` によるネイティブ変更の自動ブロック、および `fallbackToCacheTimeout: 0` による起動時ブラックアウト防止を徹底する。設定画面には Runtime Version（解決済み fingerprint ハッシュ）・Update 状態表示および手動更新確認ボタンを備える。運用詳細・アプリバージョン運用ルールは [docs/engineering/eas-update-guidelines.md](../engineering/eas-update-guidelines.md) を参照。

## Security and Privacy Defaults
- Prefer local storage and local processing unless a feature clearly needs external transfer.
- Allow external handoff only from an explicit user action, such as opening the OS share sheet from a saved record detail or initiating a local backup export.
- Request only the minimum camera, photo, and location access needed for the active feature.
- Request foreground location when resolving capture-review defaults or at save time, and keep meal saving available even if location permission is denied.
- Capture-review location lookup is best effort and may reuse the most recent nearby meal to initialize homemade state, but it must never block manual edits or saving.
- Write GPS EXIF only when save-time location permission is granted and coordinates are actually available; otherwise save the JPEG without GPS metadata.
- Treat photos, notes, location data, export data, and file paths as sensitive user data.
- Do not assume external AI, cloud backup, or sync is allowed by default; require explicit user intent. Local ZIP backup export and restore require explicit user trigger and use sandboxed staging with strict path sanitization (Zip Slip prevention). Exported ZIP files are retained in the application cache directory until system cleanup to ensure the OS share sheet or file saver completes successfully, while staging directories are cleaned up immediately.
- AI 入力補助の既定動作では写真やメモを外部送信せず、新規保存時および detail edit modal の保存時ともに、ユーザーが提案を採用して適用済みの AI メタデータが存在する場合に限り最小限の metadata（`ai_confidence` と `ai_source`）だけを `meals` レコードに保存する。Settings で任意の Gemini（Flash-Lite）を有効にした場合のみ、EXIF を除去した縮小写真のみを Gemini API へ送信し、API キーおよび設定は独立ローカル DB（`DiningMemoryGeminiConfig.db`）に隔離保管してアプリ独自のローカル ZIP バックアップ（`BackupService`）および比較ログ JSONL 書き出しから除外する（Android の `android:allowBackup="true"` によるユーザー自身の Google Drive 暗号化自動バックアップには含まれ得るが、OTA 配信維持のため OS バックアップ除外ルールは設けないオーナー許容方針）。
- 3 モデル比較（および任意 Gemini 併用時）の精度・利用状況分析のため、既存の `DiningMemory.db` およびローカル ZIP バックアップとは完全に分離された独立ローカル SQLite DB（`DiningMemoryAiComparison.db`）へ、1 `mealId` につき 1 件（テキストのみ 1〜2 KB 程度）の比較ログを保存する。比較ログには各モデル（ローカル 3 モデル、および Gemini 有効時は `gemini_flash_lite`）の予測上位・ユーザー選択・自動入力下書き（料理名・ジャンル・`noteDraft`）の最終帰結（残存・編集・削除・スキップ）を記録し、API キー・写真実体・`photo_path`・位置情報・自由記述メモ本文・生 API レスポンスは保存しない。詳細編集モーダルで比較を実行し明示選択して保存した場合は、同一 `mealId` の既存ログを編集由来の印（`recordOrigin`, `editedAfterCapture`, `editedAt`, `editCount`, `initialSelectionOutcome`）付きで上書き（既存ログがない場合は `edit_only_no_capture_log` として 1 件新規作成）し、最終採用率として集計できる。設定画面の AI 関連セクションから JSONL テキスト単体（写真なし・ZIP 化なし）を OS 共有シートで書き出し、また比較ログのみを削除できる。
- local AI spike でも写真やメモの外部送信は行わず、Settings の user opt-in がない限り AI 入力補助を無効にする。
- Settings の runtime status も外部照会を行わず、端末内で native module / supported ABI / app-local model path の存在だけを確認する。
- Records detail may hand off the current meal to the OS share sheet, but should not store posting state or send data automatically.
- Keep secrets out of source control and out of runtime logs (`src/utils/logSanitizer.ts` masks API keys such as `AIza...`, `x-goog-api-key`, `key=` query parameters, and secret-named fields as `[MASKED_SECRET]`).

## Quality and Delivery Defaults
- Keep the core capture, save, search, and export paths covered through a mix of unit, integration, and device-level verification.
- Treat type checking, linting, and automated tests as the normal gate for meaningful app changes.
- Keep build and release assumptions aligned with the Bare Workflow (git-tracked `android/`) and standard Expo CLI / EAS tooling rather than maintaining diverging delivery paths. Android unit tests (`npm run test:android`, running `cd android && ./gradlew :app:testDebugUnitTest --stacktrace`) run locally and in the CI `native-build` job alongside JS/TS checks.
- For local Android installs, prefer the fast `arm64-v8a` release wrapper as the day-to-day path and keep the full ABI build for broader compatibility checks.
- Prefer privacy-preserving crash and usage diagnostics; do not introduce telemetry that weakens the app's local-first posture by default.

## Implementation Boundaries
- UI details belong in `docs/ux/`.
- Table-by-table schema details belong in `docs/domain/database-design.md`.
- Coding rules belong in `docs/engineering/coding-standards.md`.

## Current Decisions Worth Preserving
- Bottom-tab navigation is the main shell.
- Camera is the main entry point for the app.
- Search and stats exist as first-class tabs rather than hidden tools.
- The project keeps a strong privacy and local-storage bias.
- The current app supports local ZIP backup export and restore, while cloud backup, external export, and remote AI sync remain out of scope. In Expo SDK 52-58, staging and file operations utilize `expo-file-system/legacy`; non-legacy FileSystem migration is planned for a future release.
- AI 入力補助は save / update flow の外側に置き、失敗時でも手入力保存を妨げない。
- local AI runtime が未組み込みの build では、review に disabled reason を出し、mock 候補で自動的に置き換えない。
