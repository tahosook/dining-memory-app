# Database Design

## Meta
- Purpose: describe the current local data model and storage responsibilities.
- Audience: engineers working on persistence, search, sync, or analytics.
- Update trigger: schema changes, indexing changes, or storage policy changes.
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/architecture/tech-spec.md](../architecture/tech-spec.md)

## Source of Truth
- The active schema for meal records and app settings lives in `src/database/services/localDatabase.ts` (`DiningMemory.db`, `DATABASE_SCHEMA_VERSION = 2`).
- AI model comparison analytics logs (post-capture auto comparison and edit-modal on-demand comparison across the 3 local models plus optional Gemini/Gemma candidate) are stored in a separate additive local SQLite database (`DiningMemoryAiComparison.db`) managed independently from `DiningMemory.db` so existing `meals` schema and ZIP backup/restore compatibility remain untouched.
- Optional cloud AI credentials (`api_key`), model preference (`model_id`, defaulting to `gemini-flash-lite-latest`), and opt-in flag (`enabled`) for Gemini/Gemma candidates are stored in a dedicated isolated SQLite database (`DiningMemoryGeminiConfig.db`), completely separate from `DiningMemory.db` and `DiningMemoryAiComparison.db`, guaranteeing that API keys are never included in `BackupService` app ZIP exports or comparison JSONL logs. Note that because `AndroidManifest.xml` keeps `android:allowBackup="true"` and no native backup-exclusion XML rules are added to preserve OTA-only delivery, `DiningMemoryGeminiConfig.db` can be included in Android Auto Backup (the owner's encrypted Google Drive backup), which is explicitly accepted by owner decision.
- This document explains the intent and responsibilities of those schemas.
- `MealService` remains the persistence-facing API for meal records, while pure meal logic such as default names, nearby location reuse, search filters, and statistics ranking lives under `src/domain/meals/`.

## Current Tables
- `meals`: primary meal record with name, type, cuisine, minimal AI metadata, notes, homemade flag, homemade style `cooking_level`, location, time, image paths, derived `search_text`, tags, and deletion flags.
- `app_settings`: persistent app preferences and local feature flags such as `ai_input_assist_enabled`, `meal_input_assist_model_version`, `meal_input_assist_model_status`, `meal_input_assist_model_downloaded_at`, `meal_input_assist_model_error_message`, `mediapipe_classifier_model_id`, `mediapipe_model_*`, and per-model keys `mediapipe_model_<modelId>_*`.
- `search_vectors`: legacy additive table kept only for migration compatibility. current app behavior does not actively read or write semantic-search vectors.
- `ai_model_comparison_logs` (in separate `DiningMemoryAiComparison.db`, `PRAGMA user_version = 2`): AI model comparison analytics log (JSONL payload `schema_version = 1`, ~1–2 KB text-only per `meal_id`, enforced via `UNIQUE INDEX idx_ai_comparison_logs_meal_id_unique` on `meal_id`). Records local 3-model Top-3 predictions (plus optional `gemini_flash_lite` predictions when enabled, and sanitized `errorMessage` up to 240 chars restricted exclusively to `gemini_flash_lite` on failure), inference status/latency, user selection (`adopted_cooking_method_9class` / `adopted_universal_dining_23class` / `adopted_personal_dual_dish` / `adopted_gemini_flash_lite` / `explicit_none` / `implicit_none`), draft outcomes (`mealName`, `cuisine`, `noteDraft`), and edit-overwrite provenance (`recordOrigin`: `capture_only` / `capture_overwritten_by_edit` / `edit_only_no_capture_log`, `editedAfterCapture`, `editedAt`, `editCount`, `initialSelectionOutcome`). Excludes API keys, photos, `photo_path`, location coordinates/names, raw API responses, and raw free-form note bodies.
- `gemini_assist_config` (in separate `DiningMemoryGeminiConfig.db`, `schema_version = 2`): Single-row preference table storing `enabled` (default `0`), `api_key` (`TEXT`, nullable), and `model_id` (`TEXT`, default `'gemini-flash-lite-latest'`) outside `DiningMemory.db` / `app_settings` and excluded from `BackupService` app ZIP backups (may be included in Android Auto Backup under `android:allowBackup="true"`, explicitly accepted by owner decision for OTA-only delivery).

## Planned Additive Tables
- Additional analytics or support tables should stay additive and must not become the primary source of truth for meal history.

## Storage Rules
- Keep the device-local database as the primary source of truth.
- Store images as files and keep file paths in the database.
- Use indexed columns for high-frequency lookups such as meal date, meal name, location, and deletion state.
- Keep optional fields optional; do not force data where the user did not provide it.
- `meals.cooking_level` stores homemade style as `quick` / `daily` / `gourmet`; eating-out records keep it unset.
- AI 入力補助は、新規保存時および detail edit modal の保存時に、ユーザーが提案を採用して適用済みの AI メタデータが存在する場合に限り最小限の metadata（`ai_confidence` と `ai_source`）だけを `meals` に保存し、生レスポンスや候補一覧を `meals` に混ぜない。
- 比較ログ（および `DiningMemoryGeminiConfig.db`）は `DiningMemory.db` とは独立した SQLite DB に保存し、アプリ独自の ZIP バックアップ（`BackupService`）には含めない。比較ログの書き込み失敗時も食事保存・更新を妨げず、同一 `meal_id` あたり 1 件を保ちつつ編集由来の印（`recordOrigin` 等）を残す。なお、`DiningMemoryGeminiConfig.db` は `android:allowBackup="true"` により Android 自動バックアップ（ユーザー自身の Google Drive 暗号化バックアップ）には含まれ得るが、OTA 配信維持のためオーナー判断により許容し、ネイティブ除外ルールは追加しない。また `photoLifecycle.ts` の `.db` 保護境界により孤児写真クリーンアップ対象から除外する。
- 比較ログの書き出しは既存バックアップ ZIP へ相乗りせず、設定画面の AI 関連セクションから JSONL テキスト単体（`dining-memory-ai-comparison-YYYYMMDD-HHMMSS.jsonl`、写真・位置情報・自由メモ本文なし）として OS 共有シート経由でエクスポートし、ログのみ独立して削除できる。
- `app_settings` は user-controlled feature flags や meal input assist model の導入状態を保存し、実際の ready 判定は app-local fixed path の file existence を優先する。
- Preserve latitude and longitude when available, and allow service-layer logic to reuse an existing place name when a new record is captured within roughly 100 meters of a known location.
- The same location history can also be used to initialize `is_homemade` from a recent nearby meal record, but this remains a service-layer decision rather than schema state.
- Photo persistence and EXIF writes are handled in `src/media/`; the database stores displayable file paths and does not store image blobs. `meals.photo_path` は高解像度の original 画像パスを保持し、`meals.photo_thumbnail_path` は一覧表示用サムネイル（長辺320px）の永続パスを保持する。thumbnail 生成は保存後に非同期実行または一覧表示時に lazy fill され、生成失敗や既存レコードでの NULL は許容され、一覧表示時は `photo_thumbnail_path ?? photo_path` でフォールバックする。

## Search and Analytics Intent
- `MealService.searchMeals` では、ネイティブ SQLite 実行時に SQL WHERE 句（`is_deleted`, `meal_datetime`, `cuisine_type`, `is_homemade`, `cooking_level`, `location_name`, `search_text` / `meal_name` / `notes`）を唯一のフィルタリング責務とし、無制限なデータロードを防ぐため `limit` および `offset` によるページネーションをサポートする（シングルユーザー・ローカル端末利用を前提とし、将来のバックグラウンド同期や大量データ高速走査時は `meal_datetime` + `id` による keyset pagination への発展を想定）。
- Analysis tables should stay additive and not block core capture and browse flows.
- Generated insights should be separable from raw meal records.
- Export and backup formats should stay versioned and preserve the relationships needed to rebuild meals, ingredients, images, settings, and generated insights.
- `search_vectors` は legacy schema として残すが、current feature path では source of truth にしない。

## Backup and Export Specification (Issue #63)
- バックアップアーカイブは単一 ZIP 形式（`dining-memory-backup-YYYYMMDD-HHMMSS.zip`）でエクスポートする（`DiningMemoryAiComparison.db` の AI 比較ログはバックアップ ZIP には同梱せず、設定画面 AI セクションからの JSONL 単体書き出しで扱う）。
  - `manifest.json`: `formatVersion`（現在 1）、`appId`、`appVersion`、`schemaVersion`（現在 2）、`exportedAt`（ISO8601）、`mealCount`、`photoCount` を保持。
  - `database/meals.json`: `PersistedMealRow` をポータブル化した JSON 配列。端末依存の絶対パス `photo_path` は `photo_file_name`（ファイル名のみ）に正規化。`photo_thumbnail_path` は除外する。
  - `database/app_settings.json`: `app_settings` のポータブル JSON 配列。
  - `photos/<filename>.jpg`: 参照されているオリジナル写真ファイルのみを格納。サムネイル（`-thumb.jpg`）は同梱しない。
- 復元（インポート）時は、一時展開ディレクトリでのマニフェスト・データ構造・写真整合性検証およびユーザー確認を経て、写真を `documentDirectory` へ配置し、SQLite トランザクション内で既存データを一括置換する。復元時は `meals` および `app_settings` の置換と同時に `search_vectors` もクリアする（再インデックスは将来対応）。
- 復元後の `meals.photo_path` は新環境の `${documentDirectory}${photo_file_name}` に書き換えられ、`photo_thumbnail_path` は NULL に設定される（一覧表示は既存の `photo_thumbnail_path ?? photo_path` フォールバックで即時表示される）。トランザクション成功後、新DBで参照されなくなった旧バックアップ由来の写真や旧サムネイルは、写真ライフサイクル管理（Issue #88）によって安全に回収される。復元失敗（ロールバック）時は旧ファイルと旧DBが維持され、クリーンアップは実行されない。


## Current Implementation Notes
- The active schema is intentionally small while capture, save, search, and settings behavior stabilizes.
- `search_text` は current text and filter search path を支える field として扱う。
- `cooking_level` は legacy `easy` / `medium` / `hard` を service layer で `quick` / `daily` / `gourmet` に正規化し、自炊記録では明示入力または保存時推論で設定する。
- `MealService.updateMeal` では、nullable な optional フィールドについて `undefined`（キー未指定）は既存値を維持し、`null`（明示指定）は DB 上 `NULL` にクリアする（必須フィールド `meal_name`, `is_homemade`, `photo_path`, `meal_datetime` は `null` 不可）。
- `MealService.updateMeal` で検索対象フィールド（`meal_name` / `cuisine_type` / `location_name` / `notes` / `tags`）が更新またはクリアされた場合、`search_text` 未指定時は最新値から再生成される（検索対象外フィールドのみの更新では既存の `search_text` を維持する）。
- `search_vectors` は既存 install の migration 互換性のため残し、current feature path では更新しない。

## Schema Versioning
### `DiningMemory.db`
- `PRAGMA user_version = 1`: current legacy baseline with `meals` and `app_settings`.
- `PRAGMA user_version = 2`: adds `search_vectors` as a legacy additive table retained for compatibility.
- Existing installs that still report `user_version = 0` should be migrated forward through the same additive statements instead of assuming a clean install.

### `DiningMemoryAiComparison.db`
- `PRAGMA user_version = 1`: initial `ai_model_comparison_logs` table and non-unique `meal_id` index.
- `PRAGMA user_version = 2`: consolidates any duplicate `meal_id` rows inside an exclusive transaction (`consolidateDuplicateMealRows`) and enforces `UNIQUE INDEX idx_ai_comparison_logs_meal_id_unique ON ai_model_comparison_logs(meal_id)` for atomic edit-modal upsert. Writes run sequentially via an in-process write queue.

### `DiningMemoryGeminiConfig.db`
- `PRAGMA user_version = 1`: initial single-row `gemini_assist_config` table (`id`, `enabled`, `api_key`, `updated_at`).
- `PRAGMA user_version = 2`: adds `model_id` (`TEXT NOT NULL DEFAULT 'gemini-flash-lite-latest'`) to persist the selected Gemini/Gemma preset or custom model ID.

## Design Notes
- Favor small records and file paths over BLOB-heavy rows.
- Preserve data needed for export, backup, and future migration.
- Keep indexing focused on the read paths users actually use: date, meal identity, location, deletion state, and search support.
- Treat cleanup and maintenance as additive safety work: remove orphaned, temporary, or low-value generated data without risking primary meal history. soft delete（`is_deleted = 1`）されたレコードの写真・サムネイル実体は、論理削除セマンティクスおよびバックアップ整合性を保つため DB 参照中として保護し、DB から物理削除された場合にのみ孤児ファイルとして安全に回収する。
- Keep the schema readable enough that new table changes can be reviewed without reopening the entire app architecture.

