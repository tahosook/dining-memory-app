# Documentation Index

## Meta
- Purpose: entry point for reading and maintaining project documentation.
- Audience: AI agents, contributors, and future maintainers.
- Update trigger: add, rename, or deprecate any canonical document.
- Related docs: [AGENTS.md](../AGENTS.md), [docs/engineering/context-map.md](./engineering/context-map.md)

## Read First
1. [AGENTS.md](../AGENTS.md)
2. [docs/engineering/context-map.md](./engineering/context-map.md)
3. This index when you need the broader documentation map
4. The document that matches the task category

## Reader Paths

### For You
- [docs/product/overview.md](./product/overview.md): 何を作りたいか、誰のためのものか、将来どうしたいか
- [docs/product/progress.md](./product/progress.md): 今どこまでできているか、何が未実装か

### For Implementation
- [docs/engineering/context-map.md](./engineering/context-map.md): task ごとに読むべき最小 context の索引
- [docs/architecture/tech-spec.md](./architecture/tech-spec.md): current stack, runtime assumptions, and app-level architecture.
- [docs/ux/screen-designs.md](./ux/screen-designs.md): current screen behavior
- [docs/ux/user-flows.md](./ux/user-flows.md): current implemented flows
- [docs/domain/database-design.md](./domain/database-design.md): current storage rules
- [docs/engineering/coding-standards.md](./engineering/coding-standards.md): coding rules
- [docs/engineering/development-workflow.md](./engineering/development-workflow.md): verification and workflow
- [docs/engineering/verification-checklist.md](./engineering/verification-checklist.md): 変更区分（Tier 0〜3）別の実機要否基準・自動化カバレッジ・実機必須チェックリスト正本
- [docs/engineering/github-security-settings.md](./engineering/github-security-settings.md): GitHub security / quality settings and manual setup checklist
- [docs/engineering/release-keystore-guidelines.md](./engineering/release-keystore-guidelines.md): Android release signing key generation, secure storage, and CI/EAS secret injection procedures
- [docs/engineering/eas-update-guidelines.md](./engineering/eas-update-guidelines.md): OTA (EAS Update) operational criteria, runbook, rollback procedures, and native compatibility boundary
- [docs/engineering/dependency-policy.md](./engineering/dependency-policy.md): dependency classification, Expo SDK upgrade playbook, and native compatibility gates
- [docs/engineering/mediapipe-overview.md](./engineering/mediapipe-overview.md): MediaPipe 食事分類システム全体の鳥瞰図、正本管理、コンポーネント構成、開発者 Runbook
- [docs/engineering/golden-test-set-v2-specification.md](./engineering/golden-test-set-v2-specification.md): MediaPipe 食事分類 Golden Test Set v2 (106枚) の仕様、選定根拠、制約事項、運用方法
- [docs/engineering/food-labeling-guidelines.md](./engineering/food-labeling-guidelines.md): 食事画像ラベリング用スクリプトの責務、優先度、打ち止めライン
- [docs/engineering/mediapipe-labeling-workflow.md](./engineering/mediapipe-labeling-workflow.md): MediaPipe 用ラベル改善 loop の目的、guardrail、停止条件
- [docs/engineering/mediapipe-dataset-recovery.md](./engineering/mediapipe-dataset-recovery.md): Git 管理外（.gitignore 対象）の MediaPipe 食事画像データセット構成、外部保管方針、復元手順 Runbook

## Canonical Docs

### Repository
- [README.md](../README.md): setup, scripts, and high-level onboarding.
- [AGENTS.md](../AGENTS.md): AI agent fixed working rules.
- [TASKS.md](../TASKS.md): current task candidates and rough priority.
- [PLANS.md](../PLANS.md): short implementation plans for larger work.

### Product
- [Overview](./product/overview.md): product vision, target user, MVP scope, and non-goals.
- [Progress](./product/progress.md): current implementation progress, available features, and planned next areas.

### Architecture
- [Tech Spec](./architecture/tech-spec.md): current stack, runtime assumptions, and app-level architecture.

### Domain
- [Database Design](./domain/database-design.md): current schema, table responsibilities, and storage rules.

### UX
- [Screen Designs](./ux/screen-designs.md): screen structure, states, and interaction details.
- [User Flows](./ux/user-flows.md): main journeys, exception flows, and UX rules.

### Engineering
- [Context Map](./engineering/context-map.md): task-specific reading map for reducing unnecessary context use.
- [MediaPipe Overview](./engineering/mediapipe-overview.md): MediaPipe 食事分類システムの全体像、アーキテクチャ図、正本リンク集、改修 Runbook.
- [Golden Test Set v2 Specification](./engineering/golden-test-set-v2-specification.md): MediaPipe 食事分類 Golden Test Set v2 (106枚) の仕様、選定根拠、制約事項、運用方法.
- [Coding Standards](./engineering/coding-standards.md): code-level conventions, review checks, and implementation discipline.
- [Development Workflow](./engineering/development-workflow.md): task flow, verification, prohibited shortcuts, and definition of done.
- [Verification Checklist](./engineering/verification-checklist.md): 変更区分（Tier 0〜3）別の実機確認要否基準、自動化済みカバレッジ対応表、および実機必須チェックリスト正本.
- [GitHub Security Settings](./engineering/github-security-settings.md): CodeQL, Dependabot, Secret scanning, branch protection, and Actions permission setup.
- [Release Keystore Guidelines](./engineering/release-keystore-guidelines.md): Android 本番リリース署名鍵（Keystore）の生成規格、多重保管・バックアップ運用、および各ビルド環境へのシークレット注入方針.
- [EAS Update Guidelines](./engineering/eas-update-guidelines.md): EAS Update (expo-updates) を用いた OTA 緊急配信の運用基準、公開手順、ロールバック手順、および互換性保護.
- [Dependency Policy](./engineering/dependency-policy.md): 依存関係の4層分類、Expo SDK アップグレード手順、Dependabot 運用方針、ネイティブ互換性ゲート.
- [Food Labeling Guidelines](./engineering/food-labeling-guidelines.md): MediaPipe 用ラベル設計と教師データ作成に向けたスクリプト修整の判断ルール.
- [MediaPipe Labeling Workflow](./engineering/mediapipe-labeling-workflow.md): MediaPipe 用ラベル改善 loop の自動化方針、guardrail、停止条件.
- [MediaPipe Dataset Recovery](./engineering/mediapipe-dataset-recovery.md): Git 管理外（.gitignore 対象）の MediaPipe 食事画像データセット構成、外部保管方針、復元手順 Runbook.
- [Immediate Improvements](./engineering/immediate-improvements.md): 今すぐ入れるべき具体的な改善案と優先度.

### Notes
- [notes/](./notes/): temporary investigations, incident follow-ups, and one-off fixes.
- [Food Labeling Pipeline (Historical Design Memo)](./architecture/food-labeling-pipeline.md): pre-implementation design record retained for historical context only (current canonical spec: [MediaPipe Overview](./engineering/mediapipe-overview.md)).
- [deprecated/](./deprecated/): retired pre-reorganization documents and completed refactoring plans kept only for historical reference.

## Writing Rules
- Put each topic in one canonical document only.
- Prefer links over duplication.
- If you create a new canonical doc, add it here and in `README.md`.
- If a document is temporary or historical, place it under `docs/notes/` or `docs/deprecated/` and mark it clearly.

## Suggested Reading Paths
- Development task: AGENTS -> Context Map -> only the docs, source, and tests needed for the task.
- Product direction: Product Overview -> Product Progress.
- Setup or scripts: README -> the task-specific canonical doc.
- Broad documentation review: use this index after the context map when the task truly spans categories.
