# 実装進捗

## Meta
- Purpose: 現在の実装進捗と、今使える機能の範囲を整理する。
- Audience: プロダクト確認者、オーナー、将来の判断に関わる人。
- Update trigger: 実装済み機能、未実装機能、優先順位、マイルストーンが変わったとき。
- Related docs: [AGENTS.md](../../AGENTS.md), [docs/index.md](../index.md), [docs/product/overview.md](overview.md), [docs/architecture/tech-spec.md](../architecture/tech-spec.md)

この文書は、現在の実装進捗を日本語で確認するための文書です。

## Summary
Dining Memory は、撮影して保存し、一覧・検索・期間別の統計サマリーで振り返るところまでが動く段階にあります。
capture review（撮影および写真ライブラリ選択後）では AI 入力補助が有効な場合にローカル 3 つの MediaPipe モデルを自動実行して比較提示し、詳細編集モーダル（`MealEditModal`）でもオンデマンドで同じ 3 モデル比較（＋Settings で任意有効化時は 4 つ目の Gemini / Gemma クラウド候補を並行実行）を利用できます。
比較 UI では各モデル行のステータス（待機中 / 解析中 / Gemini は経過秒表示 / 結果要約 / エラー時の再試行）を表示し、手入力・既存値を保護した上で選択モデルの料理名・料理ジャンル・`noteDraft` を反映します。capture review 中は Android プレビュー安定性のため `ExpoCameraView` を不透明なバックドロップの背後でマウント維持したまま review overlay を重ねます。
Settings には AI 入力補助の事前許可、任意の Gemini / Gemma クラウド候補設定（API キー・モデル選択・トグル）、MediaPipe / GGUF モデルの導入管理・runtime status、3+1 モデル比較ログ（`DiningMemoryAiComparison.db`）の JSONL 単体書き出し・削除、ローカル ZIP バックアップ／復元、EAS Update 手動更新確認が入っています。
クラウド自動バックアップはまだ実装していません。ローカル ZIP バックアップのエクスポートと復元は実装済みです。
一覧の詳細画面から、明示的な操作で X 共有に進む最小導線を持っています。

## 現在使える機能
- カメラで写真を撮影し、内容を確認してから保存する
- 初回のカメラ利用時に、最小限の権限説明を見てから撮影を始める
- 料理名、料理ジャンル、場所、メモ、自炊フラグを付けて記録する
- capture review では撮影後にローカル 3 モデル（任意設定時は＋Gemini/Gemma）を自動実行して比較し、詳細編集モーダルでは明示操作で同じ比較を実行して、選んだ候補を料理名・ジャンル・メモ欄へ反映する（既存の手入力値は自動上書きしない）
- 記録一覧を日付ごとに見返し、詳細画面で大きい写真を確認する
- 記録を詳細画面から編集・削除し、自炊記録では自炊スタイルも扱う
- 記録詳細から、共有シート経由で気に入った写真だけ X 投稿に進む
- テキスト検索、料理ジャンル、場所フィルター、自炊フィルターで探し、結果からそのまま編集・削除する
- 期間別の総記録数、自炊比率、よく記録する料理ジャンル・場所、短いふりかえり文を確認し、更新失敗時は再試行する
- 設定画面でプライバシー方針、AI 入力補助と任意クラウド Gemini/Gemma 設定、モデル導入状態、比較ログ（JSONL 書き出し／削除）、ローカル ZIP バックアップ（エクスポート／復元）、ローカルデータ削除、アプリ情報・OTA 更新確認を操作する

## 機能ごとの進捗
### 完了
- 撮影から保存までの基本フロー
- 記録一覧の表示、編集、削除
- 基本検索
- 簡易統計
- 設定画面の最小構成
- ローカル保存を前提にしたデータアクセス層
- 内部データのエクスポート・インポート（バックアップ／復元）基盤（Issue #63）
- 一覧表示用サムネイルの生成・永続化・遅延生成基盤（Issue #56, #64）
- メイン写真保存時のネイティブリサイズ・JPEG圧縮（1600px / JPEG 80%）およびフォールバック機構（Issue #86）
- 写真世代（photo generation）ベースの非同期サムネイル処理による写真回転・サムネイルライフサイクルの分離と競合耐性確保（Issue #87）
- 記録一覧（RecordsScreen）におけるページネーション（50件単位の無限スクロール・追加読み込み）機構（Issue #89）

### 一部実装
- AI 入力補助
  - capture review では AI 入力補助が有効な場合にローカル 3 つの MediaPipe モデル（`cooking_method_9class` / `universal_dining_23class` / `personal_dual_dish`）をバックグラウンド自動実行して比較提示し、詳細編集モーダル（`MealEditModal`）でもオンデマンド実行（`3モデルで候補を作成` / `3モデル＋Geminiで候補を作成`）で同じ比較を利用できる
  - 採用したモデルの料理名・料理ジャンル・`noteDraft`（全 4 候補で生成）をフォームへ反映し（手入力・既存値は保護、未編集の AI 反映分のみ切替や `どれも選ばない` で復元）、料理名や副菜サジェストボタンから微調整できる
  - 比較 UI 上に各モデル行のステータス（`待機中` / `解析中...` / Gemini は `解析中... (N秒)` 経過秒表示 / 未導入 / エラー時 `再試行`）を表示する
  - Settings の opt-in と `app_settings` 保存、および任意のクラウド候補設定（`DiningMemoryGeminiConfig.db` に API キー・有効フラグ・モデル選択 `gemini-flash-lite-latest`［既定］/`gemini-flash-latest`/`gemini-4-hydrogen`/`gemma-4-31b-it`/カスタム ID を隔離保存）がある
  - 比較精度分析向けに独立 DB（`DiningMemoryAiComparison.db`）へ 1 `mealId` あたり 1 件の比較ログ（撮影後・編集時の upsert）を記録し、Settings から JSONL 単体書き出し・削除ができる
  - MediaPipe custom food classifier 向け static-image classification path（`mediapipe-static-image`）が current default runtime として Android native bridge および 4 ファイル 3 モデルの同梱アセット自動シードを配備し、Settings からのオンデマンド取得・再ダウンロードにも対応している
  - `llama.rn` の GGUF local runtime path は非既定の補助パスとして共存しており、supported device/runtime と app-local model / projector が揃う build で利用できる
  - capture review 中も Android プレビュー安定性のため `ExpoCameraView` を不透明なバックドロップの背後でマウント維持する
  - 条件を満たさない build では disabled reason を返し、manual save はそのまま使える
  - Settings で meal input assist model の導入状態、ready / unavailable reason、固定 model path を確認できる
- 統計
  - 7日 / 今月 / 先月 / 全期間の period tabs、ふりかえり文、summary cards、自炊・外食 balance bar、料理ジャンル・場所の Top 3 ranking まで
- 検索
  - text、料理ジャンル、場所、自炊フィルターを使う local text/filter path まで

### 未実装
- クラウド自動同期・クラウドバックアップ
- 高度な行動パターン分析
- 栄養情報推定
- レシピ提案

## 現在の実装範囲
### Camera
- 明示的なカメラ権限リクエスト
- 権限拒否時の設定アプリ導線
- 写真撮影および写真ライブラリからの 1 枚選択（`写真から追加`）
- 撮影後レビュー
- review / 詳細編集上のマルチモデル比較 UI（`MultiModelAssistSection`: capture 時 3+1 モデル自動比較、編集時オンデマンド実行、料理名／副菜サジェストボタン、全 4 候補の `noteDraft` 反映・既存メモ追記導線、Gemini 経過秒・単独再試行）
- 保存前にネイティブリサイズ（最大長辺1600px / JPEG 80% / アスペクト比維持）と安全なフォールバックで端末内向けに軽量化
- 手動入力
- 保存後に Records へ即時遷移

### Records
- 日付グループ表示
- 詳細画面
- 編集 / 削除
- 明示的な X 共有導線
- 保存画像の表示
- 自炊スタイルの表示 / 編集

### Search
- テキスト検索
- 料理ジャンルフィルター
- 場所フィルター
- 自炊のみフィルター
- 検索結果からの詳細画面遷移
- loading / error / zero-result 表示
- エラー時の再試行導線

### Stats
- 総記録数
- 自炊 / 外食件数
- 自炊比率
- 7日 / 今月 / 先月 / 全期間の period tabs
- 短いふりかえり文
- 自炊・外食 balance bar
- よく記録する料理ジャンル・場所の Top 3 ranking
- loading / error 表示
- エラー時の再試行導線

### Settings
- プライバシー説明
- クラウド AI 候補（任意 Gemini / Gemma）の API キー保存・削除、候補追加トグル、使用モデル選択（プリセット 4 種＋カスタム ID）
- meal input assist model の status 表示・ダウンロード / 再ダウンロード / 削除
- local AI runtime status 表示
- AI モデル比較ログ（蓄積件数・推定サイズ表示、JSONL 単体書き出し、削除）
- ローカル ZIP バックアップのエクスポート / 復元・ローカルデータ削除
- アプリ情報（バージョン、ビルド情報、Runtime Version、Update 状態、EAS Update 手動確認）

## 未実装 / 構想中
- 自動的なバックグラウンド一括分類や保存後 enrichment としての料理認識
- 検索 quality 改善
- クラウド自動同期・クラウドバックアップ（ローカル ZIP バックアップ／復元基盤は実装済み）
- より深い統計・傾向分析

## 次に進める候補
- 統計に calendar、曜日 / 時間帯 trend、photo highlights などの深い insight を追加するか検討する
- 記録作成フローの入力補助を増やす
- AI 解析を入れる前に必要な最小データ項目を再確認する
