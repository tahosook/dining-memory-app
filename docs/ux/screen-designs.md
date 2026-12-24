# Screen Designs

## Meta
- Purpose: define what each screen shows and how it behaves.
- Audience: engineers and designers working on the mobile UI.
- Update trigger: layout, interaction, or screen-state changes.
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/ux/user-flows.md](user-flows.md)

## Navigation Shell
- Bottom tabs: Camera, Records, Search, Stats, Settings.
- The shared saved-record detail screen lives on the root stack above the tabs.
- Camera is the primary entry point.
- Other screens should stay lightweight and support the main capture-and-review loop.

## Camera Screen
- Main area: live camera preview.
- Top area: close and camera-flip actions.
- Main preview should not show a separate framing guide overlay or capture hint copy.
- Bottom area: centered shutter with `写真から追加` aligned at the right edge.
- States to support: permission denied, taking photo, capture review, capture error, and web/mock fallback.
- Before the first permission request, show a short explanation card and ask for permission only from an explicit CTA.
- If permission is denied, show a recovery card with a direct path to the system settings screen.
- Capture review should be vertically scrollable and start closer to the top bar so the captured photo and editing area feel like one surface.
- Capture review should show the photo first, then an optional AI suggestion section, then the fields in this order: meal name, cuisine type, homemade flag, location, note.
- Meal name should use a placeholder-only text input labeled `料理名` instead of a separate section label or helper copy.
- Cuisine type should stay visible, but the selector should hide its label inside capture review.
- Homemade should remain visible as a short inline toggle row, and its initial value may be inherited from the most recent nearby meal recorded within 80m and the last week. Manual changes should win over the auto default.
- Location and note should default to compact one-line triggers and swap into inline inputs after a single tap.
- In capture review (both camera capture and `写真から追加`), when AI input assist is enabled on Android, all 3 MediaPipe models (`cooking_method_9class`, `universal_dining_23class`, `personal_dual_dish`) run automatically in the background regardless of the single-model setting, using a single shared downsized image that is cleaned up after inference.
- Capture review displays a compact model comparison section above the meal name input (3 local MediaPipe rows `調理法 (9)` / `定番料理 (23)` / `わたし専用`, plus an optional 4th cloud row showing the selected Gemini/Gemma model short name when enabled in Settings). Each row displays its live status (`待機中`, `解析中...` — with elapsed seconds `解析中... (N秒)` on Gemini — result summary, or error with inline Gemini-only `再試行`). The user can tap one model to adopt it, switch models, tap `どれも選ばない` (explicitly rejecting all suggestions), or ignore the section and save immediately without blocking.
- Adopting a model fills `mealName` and `cuisineType` if not manually edited, reveals Top-2/3 or side-dish suggestion buttons (`サジェストボタン`) for quick refinement, and for all 4 candidates (`cooking_method_9class`, `universal_dining_23class`, `personal_dual_dish`, and Gemini/Gemma) auto-fills `noteDraft` into the note field only when the note field has no manual input (any user-entered text is strictly protected, and untouched AI auto-fills roll back cleanly when switching models or tapping `どれも選ばない`).
- Per-model failure or uninstalled state is shown inline per row without auto-downloading or hiding healthy models, and AI disabled reasons distinguish at least `設定で未許可`, `この build では未対応`, and `model / projector 未準備`. Keep the save and cancel actions available in every state.
- capture review 中は Android カメラプレビュー安定性のため `ExpoCameraView` を背面にマウントしたまま維持し、不透明なバックドロップと review overlay で前面を覆う。
- Saved photos should be resized to a practical review size for the device-first experience instead of preserving the original full-resolution capture.
- Capture review save should lock immediately after the save action starts, show `保存中...`, and disable save, cancel, close, and Android back until the save settles.
- If Android photo-save permission is missing at save time, keep the review visible and offer an alert-based recovery path to the system settings screen instead of collapsing into a generic save failure.
- After a successful save, close capture review and move directly to Records instead of showing a success modal.
- `写真から追加` は 1 枚選択のみをサポートし、picker 起動中は再タップできない状態にして、選択後は撮影時と同じ capture review / save パイプラインに合流させる。

## Records Screen
- Shows meal records grouped by date.
- 大量データ時の描画負荷・メモリ消費を抑えつつ過去記録を遡れるよう、50件単位の段階的読み込み（`onEndReached` による infinite scroll）を提供し、スクロール末尾到達で次ページを自動フェッチして日付グループにシームレスに結合する。読み込み中はリストフッターにインジケーターを表示する。
- Card layout should keep the meal name, time, location, cuisine tag, homemade/eating-out tag, and homemade style tag visible when available.
- If a thumbnail is missing, fall back to the saved photo path instead of showing an empty placeholder.
- Tapping a record card should move directly to a dedicated detail screen instead of opening an alert.
- The detail screen should show a visibly larger photo than the list card, preferring `photo_path` over `photo_thumbnail_path`.
- Tapping the detail photo should open a black full-screen viewer with contain sizing, safe-area controls, close button, swipe-down close, pinch zoom, and photo-context swiping when the current Records/Search context includes multiple photographed records.
- The detail screen should show meal details including cuisine, note, homemade/eating-out type, and homemade style.
- The detail screen should provide compact previous/next record buttons near the photo for moving through Records list order, with no action at the list ends.
- Edit and delete entry points should live on the detail screen.
- The detail edit modal should show the saved photo, allow a user-triggered right 90-degree rotation that updates the saved image file, and expose homemade style when the record is homemade.
- When the saved record has a photo, the detail edit modal can provide a user-triggered multi-model comparison path (`調理法 (9)` / `定番料理 (23)` / `わたし専用`, plus an optional 4th cloud Gemini/Gemma candidate displaying the active model short name, elapsed seconds while running, and inline Gemini-only `再試行` on error when opted in via Settings): opening the modal performs only a lightweight availability check without running inference until the user taps the explicit generate CTA (`3モデルで候補を作成` / `3モデル＋Geminiで候補を作成`), preserving existing dish name, cuisine, and notes against automatic overwrite (`採用` updates only empty or session AI-filled unedited fields across all 4 candidates including `noteDraft`, chip taps allow explicit replacement with rollback to the pre-edit value on `どれも選ばない`, and `noteDraft` offers non-destructive append for existing notes); the database (including applied `ai_confidence`, `ai_source`, and comparison log upsert when a choice was made) is updated only when the user presses the modal save action.
- The detail screen should also provide an explicit user-triggered share path for posting to X through the OS share sheet; the share composer always starts with an empty text field (never auto-including saved notes), and users manually enter text only if they want to share it alongside the photo.

## Search Screen
- Search bar should be the first thing the user sees; optional filters stay collapsed behind a compact conditions toggle.
- Text input changes should automatically refresh search results with a short debounce; there is no separate search button.
- Results should browse like a photo-first three-column grid, using thumbnails before full photo paths. 大量データ転送を防ぐため初期表示および追加ロードは60件（3列×20行）単位のページネーション（infinite scroll）とし、スクロール末尾到達で次ページをシームレスに追加ロードする。
- 検索結果件数表示は全件ロード完了時は「N件」、次ページが存在する読み込み途中は「N件+」と表示する。
- The current optional filters are cuisine type, location, and homemade-only.
- Search は current text/filter match だけを使い、semantic search は current scope に含めない。
- Result cards should open the same root-level saved-record detail screen used from Records without switching to the Records tab first.
- Opening a result should keep the current search result order as the detail previous/next navigation context.
- Use explicit loading, error, and zero-result states, and keep the previous results visible if only a refresh fails.

## Stats Screen
- Use summaries and compact cards instead of dense dashboards.
- Keep insights readable and practical, not decorative.
- The current MVP shows period tabs for 7 days, this month, last month, and all time.
- The screen should include a short reflection sentence, summary cards, a homemade/eating-out balance bar, top cuisine ranking, and top location ranking.
- Show explicit loading and retryable error states, while keeping the previous summary visible during refresh failures.
- Later candidates include a record calendar, day/time trends, photo highlights, and recently increasing genres; they are not part of the current MVP.

## Settings Screen
- Prioritize privacy, current scope, data management (backup export / restore, local data deletion), and app information.
- AI 入力補助の事前許可トグルを置き、既定では端末内処理だけで写真を外部送信しないこと（任意のクラウドAI候補を有効化したときのみ EXIF 除去済み縮小写真を送信すること）を `PrivacySection` と合わせて短く説明する。ヘッダーは左「端末内AI（ローカル3モデル）」＋右バッジ（`確認中` / `利用可能` / `未準備`）で重複のない表示とし、マルチモデル実行の readiness（Android native bridge とローカル 3 モデル中 1 つ以上の利用可否）に応じてトグルを有効化できる（旧 GGUF モデル導入 UI および単一モデル選択ラジオ UI は撤去済み）。
- 「AI入力補助」セクション内に「クラウドAI候補（任意）」ブロックを配置し、ヘッダー右端に実効状態バッジ（`確認中` / `利用不可` / `未設定` / `オフ` / `停止中` / `オン（<短縮名>）`）を表示したうえで、**1. API キー**（未登録時のみ入力欄を表示、登録済み時は末尾 4 文字のマスク表示＋「変更」「削除」ボタンに折りたたみ、「変更」タップ時のみ更新・キャンセルを展開）→ **2. 候補への追加**（「クラウドAI（Gemini / Gemma）を候補に追加」トグル。既定 OFF、端末内AI ready かつメイン ON かつ API キー保存時のみ有効、無効時は原因別の 1 行ヒントを表示）→ **3. 使用モデル**（既定は保存済みモデル名・ID の 1 行サマリーに折りたたみ、タップで `gemini-flash-lite-latest`［既定］、`gemini-flash-latest`、`gemini-4-hydrogen`、`gemini-helium`、`gemma-4-31b-it` および任意モデル ID の直接入力を開閉）の手順順で提供する。API キーおよび設定は独立 DB に保存し、アプリ独自のバックアップ ZIP には含めない（食事記録のメモ・位置情報はバックアップ ZIP に含まれるが Gemini API へは送信しない旨を分離して明記。Android OS 自動バックアップによる個人 Google Drive への暗号化バックアップには含まれ得る運用とし、OTA 維持のためオーナー判断により除外設定は追加しない）。
- 「AI入力補助」セクション内に AI モデル比較ログ（撮影後・詳細編集時のローカル 3 モデル＋任意クラウドAI候補比較）の管理ブロックを既定で折りたたまれた 1 行サマリー（件数・推定テキストサイズ）として配置し、展開時に説明文、既存バックアップ ZIP とは独立した「AI比較ログを書き出す（JSONL）」（OS 共有シート経由のテキスト単体書き出し）、および確認ダイアログ付きの「AI比較ログを削除」を提供する。
- 開発ビルド（`__DEV__`）に限り、`MediaPipeDevSection` で MediaPipe モデルの状態表示・リモート取得・再ダウンロード・削除を提供する。
- 「データ管理」セクションに「バックアップをエクスポート」と「バックアップから復元」ボタンを提供し、食事記録とオリジナル写真の単一 ZIP 書き出しおよび復元を行う。復元時は検証成功後に日時・件数・置換警告を含む確認ダイアログを表示する。
- Keep destructive actions visually separated and require explicit confirmation dialogs.

## Shared States
- Empty state: each major screen should explain what is missing and give the next useful action.
- Loading state: show progress without blocking the user longer than necessary.
- Error state: explain what failed, what data is affected, and whether retry or fallback is available.
- Zero-result state: search and filter views should suggest how to broaden or reset the query.

## Accessibility Rules
- Provide clear accessibility labels and hints for camera controls, record cards, and stats summaries.
- Keep tap targets large enough for quick use and dynamic text scaling.
- Preserve readable layouts under larger system font settings.
- Do not rely on color alone to communicate status or destructive intent.

## UI Rules
- Keep tap targets large enough for quick use.
- Favor clear labels over clever wording.
- Use explicit empty, loading, and error states.
- Keep screen behavior aligned with the current implementation before inventing new interactions.
