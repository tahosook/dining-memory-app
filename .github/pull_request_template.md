## 1. 分類 (Classification)
- [ ] Bug fix / Security
- [ ] Performance
- [ ] Test addition
- [ ] Feature

## 2. 証拠 (Evidence) ※必須
<!-- ※ CI の PR Body Gate で検査されるため、以下の 4 つの見出しテキストは変更・削除しないでください -->
### 具体的な問題 (Problem)
<!-- 何が起きているか。架空の将来予測ではなく、現在のコードベース上の事実を記述 -->

### 客観的証拠 (Evidence)
<!-- 失敗するテストログ、実測ベンチマーク、EXPLAIN QUERY PLAN、CVE、パラメータバインド確認行など -->

### 期待される効果 (Expected Impact)
<!-- この変更によってどのような改善・修正が達成されるか -->

## 3. スコープ境界 (Scope)
### 意図して変更しなかったこと (Out of Scope)
<!-- ついでにリファクタリングしなかった周辺コードを明記 -->

### 設計条件チェックリスト (Design Criteria Checklist)
<!-- 計画で合意された仕様・境界条件・レビュアー照合基準を記載 -->
- バージョンの扱い: <!-- 上げた場合: 1.X.Y → 1.A.B（APK再ビルド要・理由）／据え置きの場合: 1.X.Y 据え置き（JSのみ・OTA対象等の理由） -->
- [ ] 条件1:
- [ ] 条件2:

---

## 4. 関連 Issue (Related Issues)
<!--
  - Use 'Closes #XX' or 'Fixes #XX' when this PR fully resolves the target issue (auto-closes on merge).
  - Use 'Refs #XX' or 'Relates to #XX' for investigation spikes, partial milestones, or parent issues.
-->
- Closes #
- Refs #
- Spec / Checklist: `docs/issues/`

## 5. 台帳・ドキュメント更新 (Ledger & Documentation Updates)
<!-- Keep TASKS.md and docs/issues/ synchronized in the same PR -->
- [ ] Updated `TASKS.md` (moved from Now to Done, or updated status)
- [ ] Updated `docs/issues/issue-XX.md` (marked acceptance criteria `[x]`, updated status & PR number)
- [ ] Updated canonical docs if UX, schema, conventions, or behavior changed

## 6. 検証チェックリスト (Verification Checklist)
- 検証区分（[docs/engineering/verification-checklist.md](docs/engineering/verification-checklist.md) 参照）: <!-- Tier 0 (Docs/Scripts/Tests) / Tier 1 (JS/TS・純粋JS) / Tier 2 (ネイティブ境界) / Tier 3 (カメラ・MediaPipe・Release APK・OTA実配信) -->
- 実機確認: <!-- 不要（Tier 0/1: 機械検証で代替） / 実施済み（該当ブロック A/B/C/D を非機密形式で Evidence に記録） -->
- [ ] `npm run verify` (runs all 9 deterministic gates: verify:pr-gates, check:react-versions, check:deps, check:docs, format:check, lint, type-check, test, test:python:fast)
- [ ] JS/TS 変更時: `npm run update:rehearse`（または `npm run update:check`＋CI `native-build` の OTA Dry-Run）で OTA 互換性境界・fingerprint 不変・バンドル生成を確認済み（ネイティブ変更時を除く）
- [ ] `android/` 変更時: `npm run test:android` および `npm run build:android:debug` を実行済み
- [ ] 重要イベント該当時（Expo SDK 更新・Tier 1 ネイティブ依存変更・ビルド構成変更・`npm run release:android` 伴う更新）: `npm run check:expo-doctor` を実行し、構造エラー／メジャー不整合がないことを確認済み
- [ ] または個別検証（対話フェーズ・docs-only 確認時）: `npm run verify:quick`, `npm run check:docs`, `npm run verify:pr-gates`

