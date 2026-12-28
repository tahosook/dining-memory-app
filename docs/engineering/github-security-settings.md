# GitHub Security Settings

## Meta
- Purpose: GitHub 側で有効化する security / quality settings と repo 側設定の運用方針をまとめる。
- Audience: repo owner, maintainers, AI agents.
- Update trigger: GitHub security feature、CI required checks、Dependabot 方針、branch protection 方針を変えるとき。
- Related docs: [README.md](../../README.md), [docs/index.md](../index.md), [docs/engineering/development-workflow.md](development-workflow.md), [docs/engineering/dependency-policy.md](dependency-policy.md), [docs/engineering/release-keystore-guidelines.md](release-keystore-guidelines.md), [GitHub security and code quality docs](https://docs.github.com/en/code-security)

## Policy
- GitHub UI でしか有効化できない項目は、この repo では「手順」として管理する。repo 側変更だけで設定済みとは扱わない。
- Public repo では CodeQL default setup、Dependabot alerts、Dependabot security updates、Secret scanning、Push protection を基本的に有効化する。
- Private repo では GitHub plan、organization policy、GitHub Code Security、GitHub Secret Protection の利用条件を先に確認する。利用できない場合は repo 側の CI と Dependabot version updates だけを先に運用する。
- CodeQL は最初から required check にしない。まず alerts を確認し、false positive や運用負荷が見えてから required 化を検討する。
- Dependabot auto-merge は使わない。major update は minor / patch group に混ぜず、個別 PR として手動で確認する。

## Repo Settings Already Managed In Code
- CI workflow は `.github/workflows/ci.yml` で管理する。
- CI の `GITHUB_TOKEN` permission は workflow top-level で `contents: read` に制限する。
- 全ワークフロー（`ci.yml`, `android-release-verify.yml`, `expo-doctor.yml`, `sync-github-status.yml`）の `actions/checkout` は `persist-credentials: false` を明示する（`git push` が必要なジョブを除く）。
- CI required check として使う job 名は `static-analysis`、`test`、`native-build` とする（`static-analysis` 内で `check:react-versions`、`check:deps`、`check:docs`、`type-check`、`lint`、`format:check` を実行し、ネイティブ／Expo 構成変更時のみ `expo-doctor` を `continue-on-error: true` の非ブロッキング警告として実行。`native-build` はネイティブ影響ファイル変更時に `test:android`・`build:android:debug`・debug 署名フォールバック `build:android:release` 検証を実行し、`ci.yml` 変更時は `test:android`・`build:android:release` 検証を実行、非 docs-only かつネイティブ非変更 PR では `update:rehearse`［OTA Dry-Run］を実行）。
- PR 検証結果の集約ジョブ `verification-summary`（`needs: [static-analysis, test, native-build]`、`if: always() && github.event_name == 'pull_request'`）は Branch Protection / Ruleset の required check には含めない。実行ジョブ（`static-analysis`, `test`, `native-build`）は読み取り専用を維持し、`pull-requests: write` および Artifact URL 取得用の `actions: read` は集約ジョブ `verification-summary` のみに限定付与する。fork PR ではコメント投稿をスキップし、Step Summary のみ出力する。
- Expo Doctor 週次定期棚卸しは `.github/workflows/expo-doctor.yml`（毎週月曜 08:30 JST / `workflow_dispatch`、`expo-doctor` ステップのみ `continue-on-error: true` の非ブロッキング警告）で管理し、権限は `contents: read` に制限する。Branch Protection / Ruleset の required check には含めない。
- Android Release ビルド定期検証は `.github/workflows/android-release-verify.yml`（毎週日曜 18:00 UTC = 月曜 03:00 JST / `workflow_dispatch`、本番 Keystore 未使用の debug 署名フォールバック `arm64-v8a`）で管理し、権限は `contents: read` に制限する。Branch Protection / Ruleset の required check には含めない。
- Dependabot version updates は `.github/dependabot.yml` で管理する。詳細な 4 層分類方針と運用プロトコルは [docs/engineering/dependency-policy.md](dependency-policy.md) を参照する。
- npm updates は週1回、月曜 08:00 JST、open PR 上限 3、Tier 1（Expo/RN コア・ネイティブ境界）は除外し Tier 3 の純粋 JS / TS ツールを中心にグループ化。
- GitHub Actions updates は週1回、月曜 08:15 JST、open PR 上限 3。
- GitHub / プロジェクトステータスの Google Drive 同期は `.github/workflows/sync-github-status.yml` で管理し、権限は `contents: read`, `issues: read`, `pull-requests: read` に制限する。ステータス生成には `scripts/generate_github_status.py` を使用し、Three-Tier Tracking Model（`TASKS.md` の優先度インデックス、`docs/issues/` の仕様・受入基準進捗、GitHub PR/Issue の Active vs Later 分類）を統合して同期する。Dependabot が作成した PR の `pull_request` イベント（`github.event.pull_request.user.login == 'dependabot[bot]'`）では secrets が渡らず失敗するため `sync` ジョブをスキップし、通常の PR やその他のイベントでは従来どおり同期を実行する。

## GitHub UI Checklist
GitHub の repository 画面で以下を確認する。画面名は GitHub UI の変更で揺れることがあるため、見つからない場合は同名の Code security / Actions / Rulesets 設定を探す。

- CodeQL default setup
  - Repository > Settings > Advanced Security を開く。
  - Code Security の CodeQL analysis で Set up > Default を選ぶ。
  - JavaScript / TypeScript が対象に含まれることを確認し、Enable CodeQL を実行する。
  - 初期運用では branch protection の required check に追加しない。
- Dependabot alerts
  - Repository > Settings > Advanced Security を開く。
  - Dependabot alerts を Enable にする。
- Dependabot security updates
  - Repository > Settings > Advanced Security を開く。
  - Dependabot security updates を Enable にする。
  - Grouped security updates は必要になってから検討する。初期状態では version updates の group 設定と混同しない。
- Secret scanning
  - Repository > Settings > Advanced Security を開く。
  - Secret Protection または Secret scanning を Enable にする。
- Push protection
  - Repository > Settings > Advanced Security を開く。
  - Secret Protection が有効なことを確認する。
  - Push protection を Enable にする。
- Actions default workflow permissions
  - Repository > Settings > Actions > General を開く。
  - Workflow permissions は read-only を選ぶ。
  - Allow GitHub Actions to create and approve pull requests は OFF のままにする。
- main branch protection / ruleset
  - Repository > Settings > Rules > Rulesets または Branches を開く。
  - 対象 branch pattern は `main`。
  - Require a pull request before merging: ON。
  - Require status checks before merging: ON。
  - Required checks: `static-analysis`、`test`、`native-build`。
  - Block force pushes: ON。
  - Require branches to be up to date before merging: 推奨。
  - Require linear history: 任意。
  - Require approvals: 個人開発では強くしすぎない。必要なら 1 approval から始める。

## Operation Notes
- Dependabot PR は CI の `static-analysis`、`test`、`native-build` が通ってから手動で確認する。自動マージは行わない。
- Expo SDK、React Native、React、ネイティブモジュールの更新は Dependabot の通常更新から除外されており、[docs/engineering/dependency-policy.md](dependency-policy.md) に定める Expo SDK アップグレード手順に従って手動/AI協調スプリントで実施する。
- Dependabot alerts や Dependabot security updates で検知された脆弱性の対応手順は、[docs/engineering/dependency-policy.md](dependency-policy.md) の Security Policy を参照する。
- CodeQL alerts は導入直後に一度棚卸しし、実害があるもの、false positive、後回しにするものを分ける。
- Secret scanning alert が出た場合は、該当 secret を削除するだけでなく、provider 側で revoke / rotate する。

## References
- [Configuring default setup for code scanning](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/configure-code-scanning/configuring-default-setup-for-code-scanning)
- [Dependabot options reference](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
- [Configuring Dependabot alerts](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/configuring-dependabot-alerts)
- [Configuring Dependabot security updates](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/configuring-dependabot-security-updates)
- [Enabling secret scanning for your repository](https://docs.github.com/en/code-security/how-tos/secure-your-secrets/detect-secret-leaks/enabling-secret-scanning-for-your-repository)
- [Enabling push protection for your repository](https://docs.github.com/en/code-security/how-tos/secure-your-secrets/prevent-future-leaks/enabling-push-protection-for-your-repository)
- [About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- [Managing GitHub Actions settings for a repository](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
