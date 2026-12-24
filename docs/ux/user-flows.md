# User Flows

## Meta
- Purpose: describe how people move through the app.
- Audience: product, UX, and engineering contributors.
- Update trigger: flow changes, exception handling changes, or new tab behavior.
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/ux/screen-designs.md](screen-designs.md)

## Primary Flow: Capture a Meal
1. Open the app.
2. Land on Camera.
3. Capture a photo.
4. Review the captured image and enter meal details (`ExpoCameraView` stays mounted behind an opaque backdrop for Android preview stability).
5. When AI input assist is enabled on Android, all 3 MediaPipe classifiers (`cooking_method_9class`, `universal_dining_23class`, `personal_dual_dish`) run automatically in the background using one shared downsized photo without blocking manual entry or save (and when optional Gemini/Gemma is enabled with a saved API key in Settings, it runs concurrently using an EXIF-stripped downsized photo without delaying local 3-model display, showing elapsed seconds while running and an inline retry action on error). The user can compare the labeled results, adopt one model (auto-applying meal name and cuisine, plus auto-filling `noteDraft` into empty notes for any of the 4 candidates while preserving any user-entered text), switch models, or choose `どれも選ばない` — or save directly at any time.
6. If the current location is within 80m of a meal recorded in the last week, inherit that meal's `自炊` value as the initial toggle state. If no nearby record is found or location lookup fails, the initial state stays `off` and the user can change it manually.
7. Add location or note only when needed by tapping each compact row once.
8. Save the record only after the image is persisted locally; while saving, the review stays visible and save/cancel/close/back actions stay locked.
9. Move directly to Records after save completes.

## Alternate Flow: Add from Library
1. Open Camera.
2. Tap `写真から追加`; while the picker is opening, repeated taps do not start another picker.
3. Select a single photo from the library.
4. Enter the same capture review flow used after camera capture (including automatic 3-model MediaPipe execution and optional concurrent Gemini/Gemma comparison when enabled).
5. Save through the same local persistence pipeline.
6. Move directly to Records after save completes.

## Browse Flow
1. Open Records.
2. Browse the grouped list, which refreshes when the tab becomes active again.
3. Open a record card.
4. Review the larger photo and saved details on the dedicated detail screen.
5. Tap the detail photo when needed to inspect it in the full-screen viewer; close it with swipe down, the close button, or platform back.
6. Use the compact previous/next buttons below the detail photo to move to the adjacent newer or older record from the Records list order; tapping at either end does nothing.
7. Edit or delete the record, optionally trigger on-demand multi-model AI comparison (3 local models plus optional concurrent Gemini/Gemma) inside the edit modal when a saved photo exists (explicit CTA run preserving existing meal name, cuisine, and notes from automatic overwrite, supporting Gemini-only inline retry on error, and restoring pre-chip values on `どれも選ばない`), or open the explicit X share path (the share composer always starts with an empty text field without auto-including saved notes; users manually enter text only if needed before sharing with the photo).

## Search Flow
1. Open Search.
2. Enter text or select filters.
3. Review the result list, which reruns with the current query when the tab regains focus and keeps text/filter search as the fallback baseline.
4. Open a result card to move to the shared root-level saved-record detail screen without switching away from Search first.
5. Use the full-screen photo viewer or previous/next in the detail screen to move through the current search result order, edit or delete the record there, then go back to the Search context or refine the search and try again.

## Stats Flow
1. Open Stats.
2. Review the latest saved summary cards.
3. Revisit the tab to see refreshed totals after new captures or edits.
4. If refresh fails, retry without losing the previous summary when it is already available.

## Settings Flow
1. Open Settings.
2. Review privacy guidance, confirm local MediaPipe availability (`利用可能` / `未準備` badge), toggle `AI入力補助を使う`, and in the cloud AI block follow **1. API キー** (register/edit/delete) → **2. 候補への追加** (`クラウドAI（Gemini / Gemma）を候補に追加`, enabled only when local AI is ready, main toggle is ON, and an API key is saved) → **3. 使用モデル** (expand the collapsed summary row to choose a preset or custom ID).
3. In `__DEV__` builds, optionally inspect, download, or delete the MediaPipe model via the developer section (`MediaPipeDevSection`).
4. Expand the collapsed AI comparison log summary row to inspect accumulated log count and estimated text size, export standalone lightweight `.jsonl` comparison logs via the OS share sheet (separate from meal ZIP backups), or delete comparison logs with confirmation.
5. Export meal records and original photos as a single backup ZIP file, or select a backup ZIP to restore data after reviewing the confirmation summary (date, record count, and overwrite warning).
6. Optionally change the AI setting or delete local data.
7. Review the remaining feature scope and app info.

## Camera Permission Flow
1. Open the Camera tab.
2. If camera permission is still undetermined, show a short explanation before requesting it.
3. Request camera permission only after the user taps the explicit CTA.
4. If permission is denied, explain that the user can recover through the system settings screen.
5. Once permission is granted, return directly to the normal capture flow.

## Exception Flows
- Permission denied: explain why the permission is needed and provide a recovery path through system settings.
- Capture failure: let the user retry or return to the camera.
- Local persistence failure: do not create the meal record and show a retry path.
- Android photo-save permission denied during capture review: do not create the meal record, keep the review inputs intact, and offer a direct path to the system settings screen.
- AI suggestion failure during capture review or detail edit: keep manual input and save available, explain per-model or runtime failures briefly (showing results from any remaining healthy models in multi-model comparison, skipping only the Gemini row on offline/timeout/API error without blocking local 3 models, and marking uninstalled models without auto-downloading), and offer a retry path without resetting the current form.
- AI input assist disabled by setting or runtime blocker: keep manual input and save available, explain why AI is unavailable, and do not silently fall back to an external or mock provider. Model / projector 未配置や unsupported ABI もこの系統で扱う。
- Share handoff failure: keep the current record visible, show a retryable error, and let the user reopen the share sheet.
- Search refresh failure: keep the last successful results when possible and show a retry action.
- Stats refresh failure: keep the last successful summary when possible and show a retry action.
- Delete action: confirm destructive changes before applying them.

## UX Rules
- Keep capture and save fast.
- Prefer clear recovery options over dead ends.
- Do not hide the path back to the main capture loop.
- Keep permission, help, and recovery guidance available without forcing a long tutorial.
- Keep accessibility support aligned with the main flow, including clear labels, large tap targets, and support for assistive technologies.
