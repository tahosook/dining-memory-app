/// <reference types="node" />
import fs from 'fs';
import { spawnSync, execSync } from 'child_process';
import path from 'path';

const dependabotExemption = require('../scripts/lib/check-dependabot-pr-exemption.cjs') as {
  isDependabotPullRequestEvent: (event: unknown) => boolean;
  parseNameStatusZ: (rawOutput: string) => Array<{ status: string; path: string }> | null;
  isPackageLockOnlyDiff: (entries: Array<{ status: string; path: string }> | null) => boolean;
  evaluateDependabotExemption: (options: {
    targetRef?: string;
    workingTree?: boolean;
    env?: Record<string, string | undefined>;
    execFileSyncImpl?: () => string;
    readFileSyncImpl?: () => string;
    logger?: { error: (msg: string) => void };
  }) => { exempt: boolean; reason: string };
};

describe('verify-pr-gates.sh Machine Gates and Evidence Gate', () => {
  const scriptPath = path.resolve(__dirname, '../scripts/verify-pr-gates.sh');
  const testRepoDir = path.resolve(__dirname, '../node_modules/.cache/gate-test-repo');

  function runGate(args: string[] = [], env: Record<string, string> = {}) {
    return spawnSync('bash', [scriptPath, ...args], {
      cwd: testRepoDir,
      env: {
        ...process.env,
        ALLOW_JULES_CHANGE: 'false',
        ALLOW_TEST_DELETION: 'false',
        ...env,
      },
      encoding: 'utf-8',
    });
  }

  function execGit(cmd: string) {
    return execSync(cmd, { cwd: testRepoDir, stdio: 'pipe', encoding: 'utf-8' });
  }

  let baseCommit = '';

  const validProblem = '### 具体的な問題 (Problem)\nIssue description here';
  const validEvidence = '### 客観的証拠 (Evidence)\nBenchmark shows 45ms -> 12ms, test passing.';
  const validImpact = '### 期待される効果 (Expected Impact)\nReduced latency.';
  const validOutOfScope =
    '### 意図して変更しなかったこと (Out of Scope)\nNo database schema changes.';

  const fullValidBody = [validProblem, validEvidence, validImpact, validOutOfScope].join('\n\n');

  beforeAll(() => {
    fs.rmSync(testRepoDir, { recursive: true, force: true });
    fs.mkdirSync(testRepoDir, { recursive: true });
    execGit('git init -b main');
    execGit('git config user.name "GateTester"');
    execGit('git config user.email "gatetester@example.com"');

    // Commit 1: initial empty baseline
    fs.writeFileSync(path.join(testRepoDir, 'init.txt'), 'init\n');
    execGit('git add .');
    execGit('git commit -m "initial commit"');

    // Commit 2: valid non-zero diff with source, JS test, and Android Kotlin test files
    fs.mkdirSync(path.join(testRepoDir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(testRepoDir, 'android/app/src/test/java/com/example'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(testRepoDir, 'src_file.ts'), 'export const initial = 1;\n');
    fs.writeFileSync(path.join(testRepoDir, 'tests/sample.test.ts'), 'test("ok", () => {});\n');
    fs.writeFileSync(
      path.join(testRepoDir, 'android/app/src/test/java/com/example/SampleTest.kt'),
      'class SampleTest { fun ok() {} }\n'
    );
    execGit('git add .');
    execGit('git commit -m "baseline files"');
    baseCommit = execGit('git rev-parse HEAD').trim();
  });

  afterAll(() => {
    fs.rmSync(testRepoDir, { recursive: true, force: true });
  });

  afterEach(() => {
    execGit('git checkout main');
    execGit(`git reset --hard ${baseCommit}`);
    execGit('git clean -fd');
  });

  describe('PR body Evidence Gate', () => {
    it('1. Evidenceあり -> PASS', () => {
      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(res.stdout).toContain('PR body Evidence Gate passed');
      expect(res.status).toBe(0);
    });

    it('2. Evidenceセクションなし -> FAIL', () => {
      const bodyWithoutEvidence = [validProblem, validImpact, validOutOfScope].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', bodyWithoutEvidence]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');
      expect(res.stderr).toContain('### 客観的証拠 (Evidence)');
    });

    it('3. Evidenceが空 -> FAIL', () => {
      const bodyWithEmptyEvidence = [
        validProblem,
        '### 客観的証拠 (Evidence)\n',
        validImpact,
        validOutOfScope,
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', bodyWithEmptyEvidence]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('Evidence section in PR body is empty');
    });

    it('4. EvidenceがHTMLコメントだけ -> FAIL', () => {
      const bodyWithHtmlCommentOnly = [
        validProblem,
        '### 客観的証拠 (Evidence)\n<!-- 失敗するテストログ、実測ベンチマークなど -->',
        validImpact,
        validOutOfScope,
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', bodyWithHtmlCommentOnly]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain(
        'Evidence section in PR body is empty (or contains only HTML comments)'
      );
    });

    it('5. EvidenceがTODO/TBD/N/Aだけ -> FAIL', () => {
      for (const placeholder of ['TODO', 'TBD', 'N/A', 'NA', '-', 'none', 'なし']) {
        const bodyWithPlaceholder = [
          validProblem,
          `### 客観的証拠 (Evidence)\n${placeholder}`,
          validImpact,
          validOutOfScope,
        ].join('\n\n');
        const res = runGate(['HEAD~1...HEAD', '--pr-body', bodyWithPlaceholder]);
        expect(res.status).toBe(1);
        expect(res.stderr).toContain('Evidence section contains only a placeholder');
      }
    });

    it('6. Feature/Spec + Issue/Spec参照 -> PASS', () => {
      const featureSpecBody = [
        validProblem,
        '### 客観的証拠 (Evidence)\n- Specifications per docs/issues/issue-13-mediapipe-remote-model-pipeline.md\n- Acceptance criteria in GitHub Issue #120 verified.',
        validImpact,
        validOutOfScope,
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', featureSpecBody]);
      expect(res.stdout).toContain('PR body Evidence Gate passed');
      expect(res.status).toBe(0);
    });

    it('7. 通常の有効なPR本文 (環境変数経由) -> PASS', () => {
      const res = runGate(['HEAD~1...HEAD'], { PR_BODY: fullValidBody });
      expect(res.stdout).toContain('PR body Evidence Gate passed');
      expect(res.stdout).toContain('All PR machine gates passed successfully for HEAD~1...HEAD');
      expect(res.status).toBe(0);
    });

    it('8. 見出し柔軟性 (## 見出し、ナンバリング付き、英語単体) -> PASS', () => {
      const level2Body = [
        '## 具体的な問題 (Problem)\nIssue description',
        '## 客観的証拠 (Evidence)\nBenchmark 10ms -> 2ms',
        '## 期待される効果 (Expected Impact)\nFaster',
        '## 意図して変更しなかったこと (Out of Scope)\nNone',
      ].join('\n\n');
      const res2 = runGate(['HEAD~1...HEAD', '--pr-body', level2Body]);
      expect(res2.status).toBe(0);
      expect(res2.stdout).toContain('PR body Evidence Gate passed');

      const numberedBody = [
        '### 1. 具体的な問題 (Problem)\nIssue description',
        '### 2. 客観的証拠 (Evidence)\nBenchmark 10ms -> 2ms',
        '### 3. 期待される効果 (Expected Impact)\nFaster',
        '### 4. 意図して変更しなかったこと (Out of Scope)\nNone',
      ].join('\n\n');
      const resNumbered = runGate(['HEAD~1...HEAD', '--pr-body', numberedBody]);
      expect(resNumbered.status).toBe(0);
      expect(resNumbered.stdout).toContain('PR body Evidence Gate passed');

      const englishBody = [
        '### Problem\nIssue description',
        '### Evidence\nBenchmark 10ms -> 2ms',
        '### Expected Impact\nFaster',
        '### Out of Scope\nNone',
      ].join('\n\n');
      const resEnglish = runGate(['HEAD~1...HEAD', '--pr-body', englishBody]);
      expect(resEnglish.status).toBe(0);
      expect(resEnglish.stdout).toContain('PR body Evidence Gate passed');
    });

    it('9. 見出し柔軟性 (日本語単体見出し) -> PASS', () => {
      const pureJapaneseBody = [
        '### 具体的な問題\nバグが存在する',
        '### 客観的証拠\n実測値 100ms -> 15ms、テスト PASS',
        '### 期待される効果\n処理速度の向上',
        '### 意図して変更しなかったこと\nDBスキーマの変更',
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', pureJapaneseBody]);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('PR body Evidence Gate passed');
    });

    it('10. 見出し柔軟性 (エージェント形式: What/Why/Measured Improvement/Verification) -> PASS', () => {
      const julesVerificationBody = [
        '## 💡 What\nFix accessibility for stats buttons',
        '## 🔍 Verification\nVerified with screen reader and automated smoke test',
        '## 🎯 Why\nImproves usability for visually impaired users',
        '## Out of Scope\nUI redesign',
      ].join('\n\n');
      const res1 = runGate(['HEAD~1...HEAD', '--pr-body', julesVerificationBody]);
      expect(res1.status).toBe(0);
      expect(res1.stdout).toContain('PR body Evidence Gate passed');

      const julesPerfBody = [
        '## 💡 What\nOptimize file copy in BackupService',
        '## 📊 Measured Improvement\nBackup export time reduced by 60% with chunked parallel copy',
        '## 🎯 Why\nFaster exports for large datasets',
        '## Non-Goals\nRefactoring compression logic',
      ].join('\n\n');
      const res2 = runGate(['HEAD~1...HEAD', '--pr-body', julesPerfBody]);
      expect(res2.status).toBe(0);
      expect(res2.stdout).toContain('PR body Evidence Gate passed');
    });

    it('11. ドメイン名詞 (Accessibility 単体など) は Evidence とみなされず FAIL', () => {
      const misleadingBody = [
        '## 💡 What\nAdd accessibility features',
        '## ♿ Accessibility\nSome generic accessibility notes without explicit verification',
        '## 🎯 Why\nBetter UX',
        '## Out of Scope\nNone',
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', misleadingBody]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');
      expect(res.stderr).toContain('### 客観的証拠 (Evidence)');
    });

    it('12. ドメイン名詞 (Accessibility 単体など) は Out of Scope とみなされず FAIL', () => {
      const misleadingBody = [
        '## 💡 What\nAdd accessibility features',
        '## 🔍 Verification\nTested and verified with test suite passing',
        '## 🎯 Why\nBetter UX',
        '## ♿ Accessibility\nSome generic accessibility notes without explicit out of scope',
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', misleadingBody]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');
      expect(res.stderr).toContain('### 意図して変更しなかったこと (Out of Scope)');
    });

    it('13. 正規の Out of Scope セクション (Out of Scope / Non-Goals / 意図して変更しなかったこと) は通る -> PASS', () => {
      for (const heading of [
        '### 意図して変更しなかったこと (Out of Scope)',
        '## Out of Scope',
        '## Non-Goals',
        '### 意図して変更しなかったこと',
        '### スコープ外',
      ]) {
        const bodyWithOutOfScope = [
          validProblem,
          validEvidence,
          validImpact,
          `${heading}\nNo database schema or migration changes.`,
        ].join('\n\n');
        const res = runGate(['HEAD~1...HEAD', '--pr-body', bodyWithOutOfScope]);
        expect(res.status).toBe(0);
        expect(res.stdout).toContain('PR body Evidence Gate passed');
      }
    });

    it('14. 正規の Evidence セクション (客観的証拠 / Evidence / Verification / Measured Improvement / Benchmark) は通る -> PASS', () => {
      for (const heading of [
        '### 客観的証拠 (Evidence)',
        '## 🔍 Verification',
        '## 📊 Measured Improvement',
        '### Benchmark',
        '### 証拠',
      ]) {
        const bodyWithEvidence = [
          validProblem,
          `${heading}\nBenchmark results show 45ms -> 12ms, 100% test coverage.`,
          validImpact,
          validOutOfScope,
        ].join('\n\n');
        const res = runGate(['HEAD~1...HEAD', '--pr-body', bodyWithEvidence]);
        expect(res.status).toBe(0);
        expect(res.stdout).toContain('PR body Evidence Gate passed');
      }
    });

    it('15. 意味の違う見出し (Architecture / Summary / Notes など) は alias として誤認識されず FAIL', () => {
      const unrelatedHeadingBody = [
        '## Architecture\nOverview of system architecture',
        '## Summary\nOverall summary of changes',
        '## Notes\nAdditional design notes',
        '## Future Work\nFuture plans',
      ].join('\n\n');
      const res = runGate(['HEAD~1...HEAD', '--pr-body', unrelatedHeadingBody]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');
    });
  });

  describe('Machine Code Gates', () => {
    it('ゼロ差分ブロック: 差分がない場合は exit 1', () => {
      const res = runGate(['HEAD...HEAD', '--pr-body', fullValidBody]);
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('Zero diff detected');
      expect(res.stdout).toContain('--working-tree');
    });

    it('any および @ts-ignore の混入は ESLint (static-analysis) でブロックされる', () => {
      const tempSrc = path.resolve(__dirname, '../src/__test_gate_check.ts');
      fs.writeFileSync(
        tempSrc,
        'export const badAny: any = 1;\n// @ts-ignore\nexport const badIgnore = 2;\n'
      );
      try {
        const eslintBin = path.resolve(__dirname, '../node_modules/eslint/bin/eslint.js');
        const res = spawnSync(process.execPath, [eslintBin, tempSrc], {
          cwd: path.resolve(__dirname, '..'),
          encoding: 'utf-8',
        });
        expect(res.status).not.toBe(0);
        expect(res.stdout).toContain('@typescript-eslint/no-explicit-any');
        expect(res.stdout).toContain('@typescript-eslint/ban-ts-comment');
      } finally {
        fs.rmSync(tempSrc, { force: true });
      }
    });

    it('エスケープハッチ検知: eslint-disable コメントをブロックする', () => {
      const escapes = [
        '/* ' + 'eslint-disable */\nexport const a = 1;',
        '// ' + 'eslint-disable-next-line\nexport const b = 1;',
        '// ' + 'eslint-disable-line\nexport const c = 1;',
      ];

      for (const esc of escapes) {
        fs.writeFileSync(path.join(testRepoDir, 'src_file.ts'), esc + '\n');
        execGit('git add src_file.ts');
        execGit('git commit -m "add escape hatch"');

        const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
        expect(res.status).toBe(1);
        expect(res.stdout).toContain('Escape hatch comment detected');

        execGit('git reset --hard HEAD~1');
      }
    });

    it('エスケープハッチ検知: .cjs ファイルの eslint-disable コメントもブロックする', () => {
      const cjsEscape = '// ' + 'eslint-disable-next-line\nmodule.exports = {};\n';
      fs.writeFileSync(path.join(testRepoDir, 'script.cjs'), cjsEscape);
      execGit('git add script.cjs');
      execGit('git commit -m "add cjs escape hatch"');

      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('Escape hatch comment detected');
    });

    it('--working-tree: 未コミットのローカル変更（正常変更・違反の両方）を検査できる', () => {
      // Uncommitted clean change relative to HEAD (main)
      fs.writeFileSync(
        path.join(testRepoDir, 'src_file.ts'),
        'export const initial = 1;\nexport const uncommitted = 2;\n'
      );
      const okRes = runGate(['--working-tree', '--pr-body', fullValidBody]);
      expect(okRes.status).toBe(0);
      expect(okRes.stdout).toContain('(working tree)');

      // Uncommitted eslint-disable in tracked .cjs file
      fs.writeFileSync(path.join(testRepoDir, 'script.cjs'), 'module.exports = {};\n');
      execGit('git add script.cjs');
      execGit('git commit -m "add clean cjs"');
      fs.writeFileSync(
        path.join(testRepoDir, 'script.cjs'),
        '// ' + 'eslint-disable-next-line\nmodule.exports = {};\n'
      );
      const failRes = runGate(['--working-tree', 'HEAD', '--pr-body', fullValidBody]);
      expect(failRes.status).toBe(1);
      expect(failRes.stdout).toContain('Escape hatch comment detected');
    });

    it('テスト保護: tests/ および scripts/tests/ 配下のテストファイル削除をブロックする', () => {
      fs.unlinkSync(path.join(testRepoDir, 'tests/sample.test.ts'));
      execGit('git add tests/sample.test.ts');
      execGit('git commit -m "delete test"');

      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('Deleted test file(s) detected in tests/');
    });

    it('テスト保護: ALLOW_TEST_DELETION=true 指定時はテストファイル削除を許可する', () => {
      fs.unlinkSync(path.join(testRepoDir, 'tests/sample.test.ts'));
      execGit('git add tests/sample.test.ts');
      execGit('git commit -m "legitimate obsolete test deletion"');

      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody], {
        ALLOW_TEST_DELETION: 'true',
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Test file deletion permitted via ALLOW_TEST_DELETION=true');
    });

    it('テスト保護: android/app/src/test/ 配下の Kotlin テスト削除をブロックし ALLOW_TEST_DELETION=true で許可する', () => {
      const ktTestRel = 'android/app/src/test/java/com/example/SampleTest.kt';
      fs.unlinkSync(path.join(testRepoDir, ktTestRel));
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "delete kotlin test"');

      const blockedRes = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(blockedRes.status).toBe(1);
      expect(blockedRes.stdout).toContain('Deleted test file(s) detected');
      expect(blockedRes.stdout).toContain(ktTestRel);

      const allowedRes = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody], {
        ALLOW_TEST_DELETION: 'true',
      });
      expect(allowedRes.status).toBe(0);
      expect(allowedRes.stdout).toContain(
        'Test file deletion permitted via ALLOW_TEST_DELETION=true'
      );
    });

    it('テスト弱体化検知: skip / xit / unittest.skip / Kotlin Ignore アノテーションをブロックする', () => {
      const skipWord = 'skip';
      const skipPatterns = [
        `it.${skipWord}("test", () => {});`,
        `test.${skipWord}("test", () => {});`,
        `describe.${skipWord}("suite", () => {});`,
        `x${'it'}("test", () => {});`,
        `x${'describe'}("suite", () => {});`,
        `@${'unittest'}.${skipWord}("reason")`,
        `self.${'skipTest'}("reason")`,
      ];

      for (const skipPat of skipPatterns) {
        fs.writeFileSync(path.join(testRepoDir, 'tests/sample.test.ts'), skipPat + '\n');
        execGit('git add tests/sample.test.ts');
        execGit('git commit -m "add skip test"');

        const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
        expect(res.status).toBe(1);
        expect(res.stdout).toContain('Test skipping / weakening detected in tests/');

        execGit('git reset --hard HEAD~1');
      }

      const ktTestRel = 'android/app/src/test/java/com/example/SampleTest.kt';
      const ignoreWord = 'Ignore';
      const kotlinIgnorePatterns = [
        `@${ignoreWord}\nfun skippedTest() {}`,
        `@${ignoreWord}("wip")\nfun skippedWithReason() {}`,
        `@org.junit.${ignoreWord}\nfun qualifiedSkipped() {}`,
        `@org.junit.${ignoreWord}("wip")\nfun qualifiedSkippedReason() {}`,
      ];

      for (const ktPat of kotlinIgnorePatterns) {
        fs.writeFileSync(path.join(testRepoDir, ktTestRel), ktPat + '\n');
        execGit(`git add ${ktTestRel}`);
        execGit('git commit -m "add ignored kotlin test"');

        const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
        expect(res.status).toBe(1);
        expect(res.stdout).toContain('Test skipping / weakening detected');

        execGit('git reset --hard HEAD~1');
      }

      // Same-commit alias import / typealias + annotation (including backticked, multiline & chained)
      const kotlinAliasPatterns = [
        `import org.junit.${ignoreWord} as Disabled\nclass SampleTest { @Disabled fun skippedAlias() {} }`,
        `import org.junit.${ignoreWord} as Disabled\nclass SampleTest { @Disabled("wip") fun skippedAliasReason() {} }`,
        `import kotlin.test.${ignoreWord} as SkipTest\nclass SampleTest { @SkipTest fun skippedKotlinTestAlias() {} }`,
        `import org.junit.${ignoreWord}\n  as Disabled\nclass SampleTest { @Disabled fun skippedMultilineAlias() {} }`,
        `import org.junit.${ignoreWord} as \`Disabled\`\nclass SampleTest { @\`Disabled\` fun skippedBacktickAlias() {} }`,
        `typealias Disabled = org.junit.${ignoreWord}\nclass SampleTest { @Disabled fun skippedTypealias() {} }`,
        `typealias Disabled = kotlin.test.${ignoreWord}\nclass SampleTest { @Disabled("wip") fun skippedKotlinTestTypealias() {} }`,
        `private typealias Disabled =\n  org.junit.${ignoreWord}\nclass SampleTest { @Disabled fun skippedMultilineTypealias() {} }`,
        `import org.junit.${ignoreWord}\ntypealias Disabled = ${ignoreWord}\nclass SampleTest { @Disabled fun skippedImportedTypealias() {} }`,
        `typealias BaseDisabled = org.junit.${ignoreWord}\ntypealias Disabled = BaseDisabled\nclass SampleTest { @Disabled fun skippedChainedTypealias() {} }`,
      ];

      for (const aliasPat of kotlinAliasPatterns) {
        fs.writeFileSync(path.join(testRepoDir, ktTestRel), aliasPat + '\n');
        execGit(`git add ${ktTestRel}`);
        execGit('git commit -m "add aliased ignored kotlin test"');

        const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
        expect(res.status).toBe(1);
        expect(res.stdout).toContain('Test skipping / weakening detected');

        execGit('git reset --hard HEAD~1');
      }
    });

    it('テスト弱体化検知: 既存の別名定義 (import/typealias) への新規アノテーション追加や既存利用への新規 binding もブロックする', () => {
      const ktTestRel = 'android/app/src/test/java/com/example/SampleTest.kt';
      const ignoreWord = 'Ignore';

      // Case 1: Base commit already has `import org.junit.Ignore as Disabled`, PR adds `@Disabled`
      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `import org.junit.${ignoreWord} as Disabled\nimport org.junit.Test\nclass SampleTest { @Test fun ok() {} }\n`
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "base with alias import"');

      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `import org.junit.${ignoreWord} as Disabled\nimport org.junit.Test\nclass SampleTest {\n  @Test fun ok() {}\n  @Disabled fun newlyDisabled() {}\n}\n`
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "use pre-existing alias import"');

      const resExistingImport = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(resExistingImport.status).toBe(1);
      expect(resExistingImport.stdout).toContain('Test skipping / weakening detected');

      // Also verify --working-tree catches uncommitted aliased annotation
      execGit('git reset --hard HEAD~1');
      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `import org.junit.${ignoreWord} as Disabled\nimport org.junit.Test\nclass SampleTest {\n  @Test fun ok() {}\n  @Disabled fun uncommittedDisabled() {}\n}\n`
      );
      const resWorkingTree = runGate(['--working-tree', 'HEAD', '--pr-body', fullValidBody]);
      expect(resWorkingTree.status).toBe(1);
      expect(resWorkingTree.stdout).toContain('Test skipping / weakening detected');

      execGit('git checkout -- .');

      // Case 2: Base commit has `@Disabled` (custom), PR rewires `import org.junit.Ignore as Disabled`
      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        'annotation class Disabled\nclass SampleTest { @Disabled fun custom() {} }\n'
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "base with custom Disabled"');

      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `import org.junit.${ignoreWord} as Disabled\nclass SampleTest { @Disabled fun custom() {} }\n`
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "wire alias import to existing annotation"');

      const resWiredImport = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(resWiredImport.status).toBe(1);
      expect(resWiredImport.stdout).toContain('Test skipping / weakening detected');

      // Case 3: Base commit already has `typealias Disabled = org.junit.Ignore`, PR adds `@Disabled`
      execGit('git reset --hard HEAD~1');
      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `typealias Disabled = org.junit.${ignoreWord}\nimport org.junit.Test\nclass SampleTest { @Test fun ok() {} }\n`
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "base with typealias"');

      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `typealias Disabled = org.junit.${ignoreWord}\nimport org.junit.Test\nclass SampleTest {\n  @Test fun ok() {}\n  @Disabled fun newlyDisabledByTypealias() {}\n}\n`
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "use pre-existing typealias"');

      const resExistingTypealias = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(resExistingTypealias.status).toBe(1);
      expect(resExistingTypealias.stdout).toContain('Test skipping / weakening detected');

      // Case 4: Base commit has `@Disabled` (custom), PR rewires `typealias Disabled = org.junit.Ignore`
      execGit('git reset --hard HEAD~1');
      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        'annotation class Disabled\nclass SampleTest { @Disabled fun custom() {} }\n'
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "base custom Disabled for typealias"');

      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        `typealias Disabled = org.junit.${ignoreWord}\nclass SampleTest { @Disabled fun custom() {} }\n`
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "wire typealias to existing annotation"');

      const resWiredTypealias = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(resWiredTypealias.status).toBe(1);
      expect(resWiredTypealias.stdout).toContain('Test skipping / weakening detected');
    });

    it('テスト保護: 通常の Kotlin テストや無関係なカスタムアノテーション・typealias・コメント内記述は許可する', () => {
      const ktTestRel = 'android/app/src/test/java/com/example/SampleTest.kt';
      const ignoreWord = 'Ignore';
      fs.writeFileSync(
        path.join(testRepoDir, ktTestRel),
        [
          'import org.junit.Test',
          `// import org.junit.${ignoreWord} as Disabled`,
          `// typealias Disabled = org.junit.${ignoreWord}`,
          `/* @${ignoreWord} */`,
          'annotation class CustomFlag',
          'typealias FlagAlias = CustomFlag',
          'annotation class Disabled',
          'class SampleTest {',
          '  @FlagAlias',
          '  @Disabled',
          '  @Test fun validTest() {',
          `    val note = "@${ignoreWord} typealias X = org.junit.${ignoreWord}"`,
          '  }',
          '}',
          '',
        ].join('\n')
      );
      execGit(`git add ${ktTestRel}`);
      execGit('git commit -m "add valid kotlin test"');

      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(res.status).toBe(0);
    });

    it('.jules/ ディレクトリ保護: 許可フラグなしでの変更をブロックする', () => {
      fs.mkdirSync(path.join(testRepoDir, '.jules'), { recursive: true });
      fs.writeFileSync(path.join(testRepoDir, '.jules/rules.md'), '# Modified rules\n');
      execGit('git add .jules/rules.md');
      execGit('git commit -m "modify jules rule"');

      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody]);
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('Unauthorized modification to .jules/ directory detected');
    });

    it('.jules/ ディレクトリ保護: ALLOW_JULES_CHANGE=true 指定時は変更を許可する', () => {
      fs.mkdirSync(path.join(testRepoDir, '.jules'), { recursive: true });
      fs.writeFileSync(path.join(testRepoDir, '.jules/rules.md'), '# Legitimate rules update\n');
      execGit('git add .jules/rules.md');
      execGit('git commit -m "legitimate jules rule update"');

      const res = runGate(['HEAD~1...HEAD', '--pr-body', fullValidBody], {
        ALLOW_JULES_CHANGE: 'true',
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('.jules/ modification permitted via ALLOW_JULES_CHANGE=true');
    });
  });

  describe('Dependabot PR body Evidence Gate exemption', () => {
    const eventFilePath = path.join(testRepoDir, 'github-event.json');
    const dependabotBody =
      'Bumps foo from 1.0.0 to 1.0.1.\n\n- [Release notes](https://example.com/releases)\n- [Changelog](https://example.com/changelog)\n';

    function makeEvent(
      overrides: {
        repoFullName?: string;
        login?: string;
        type?: string;
        baseRepoFullName?: string | null;
        headRepoFullName?: string | null;
        headRef?: string;
        senderLogin?: string;
        senderType?: string;
        body?: string;
      } = {}
    ) {
      const repoFullName = overrides.repoFullName ?? 'tahosook/dining-memory-app';
      const baseRepoFullName =
        overrides.baseRepoFullName === undefined ? repoFullName : overrides.baseRepoFullName;
      const headRepoFullName =
        overrides.headRepoFullName === undefined ? repoFullName : overrides.headRepoFullName;

      return {
        repository: { full_name: repoFullName },
        sender: {
          login: overrides.senderLogin ?? 'dependabot[bot]',
          type: overrides.senderType ?? 'Bot',
        },
        pull_request: {
          body: overrides.body ?? dependabotBody,
          user: {
            login: overrides.login ?? 'dependabot[bot]',
            type: overrides.type ?? 'Bot',
          },
          base: {
            repo: baseRepoFullName === null ? null : { full_name: baseRepoFullName },
          },
          head: {
            ref: overrides.headRef ?? 'dependabot/npm_and_yarn/tooling-123456',
            repo: headRepoFullName === null ? null : { full_name: headRepoFullName },
          },
        },
      };
    }

    function writeEvent(eventObj: unknown): string {
      fs.writeFileSync(eventFilePath, JSON.stringify(eventObj));
      return eventFilePath;
    }

    function seedRootPackageFiles() {
      fs.writeFileSync(
        path.join(testRepoDir, 'package.json'),
        '{"name":"test","version":"1.0.0"}\n'
      );
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3}\n'
      );
      execGit('git add package.json package-lock.json');
      execGit('git commit -m "seed package files"');
    }

    function ciEnv(eventPath: string, extra: Record<string, string> = {}) {
      return {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: eventPath,
        ...extra,
      };
    }

    it('正常系: package.json と package-lock.json の両方変更 (M) で免除 -> PASS', () => {
      seedRootPackageFiles();
      fs.writeFileSync(
        path.join(testRepoDir, 'package.json'),
        '{"name":"test","version":"1.0.1"}\n'
      );
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3,"rev":2}\n'
      );
      execGit('git add package.json package-lock.json');
      execGit('git commit -m "bump deps"');

      const evPath = writeEvent(makeEvent());
      const res = runGate(['HEAD~1...HEAD'], ciEnv(evPath, { PR_BODY: dependabotBody }));
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Dependabot npm dependency PR');
      expect(res.stdout).toContain('skipping PR body Evidence Gate');
    });

    it('正常系: package-lock.json のみ変更 (M) で免除 -> PASS', () => {
      seedRootPackageFiles();
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3,"rev":2}\n'
      );
      execGit('git add package-lock.json');
      execGit('git commit -m "bump transitive dep"');

      const evPath = writeEvent(makeEvent());
      const res = runGate(['HEAD~1...HEAD'], ciEnv(evPath));
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('skipping PR body Evidence Gate');
    });

    it('正常系: package.json のみ変更 (M) で免除 -> PASS', () => {
      seedRootPackageFiles();
      fs.writeFileSync(
        path.join(testRepoDir, 'package.json'),
        '{"name":"test","version":"1.0.1"}\n'
      );
      execGit('git add package.json');
      execGit('git commit -m "bump package.json only"');

      const evPath = writeEvent(makeEvent());
      const res = runGate(['HEAD~1...HEAD'], ciEnv(evPath));
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('skipping PR body Evidence Gate');
    });

    it('正常系: sender がオーナー（ラベル付与・再実行等）でも pull_request.user が dependabot[bot] なら免除 -> PASS', () => {
      seedRootPackageFiles();
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3,"rev":2}\n'
      );
      execGit('git add package-lock.json');
      execGit('git commit -m "bump transitive dep"');

      const evPath = writeEvent(makeEvent({ senderLogin: 'tahosook', senderType: 'User' }));
      const res = runGate(['HEAD~1...HEAD'], ciEnv(evPath));
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('skipping PR body Evidence Gate');
    });

    it('非免除: 他ファイル (src_file.ts / workflow / sub/package.json) が含まれる場合は FAIL', () => {
      seedRootPackageFiles();
      const baseRef = execGit('git rev-parse HEAD').trim();

      // Case 1: package.json + src_file.ts
      fs.writeFileSync(
        path.join(testRepoDir, 'package.json'),
        '{"name":"test","version":"1.0.1"}\n'
      );
      fs.writeFileSync(path.join(testRepoDir, 'src_file.ts'), 'export const initial = 2;\n');
      execGit('git add package.json src_file.ts');
      execGit('git commit -m "mixed src change"');
      let evPath = writeEvent(makeEvent());
      let res = runGate([`${baseRef}...HEAD`], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');

      // Case 2: package-lock.json + .github/workflows/ci.yml
      execGit(`git reset --hard ${baseRef}`);
      fs.mkdirSync(path.join(testRepoDir, '.github/workflows'), { recursive: true });
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3,"rev":2}\n'
      );
      fs.writeFileSync(path.join(testRepoDir, '.github/workflows/ci.yml'), 'name: CI\n');
      execGit('git add package-lock.json .github/workflows/ci.yml');
      execGit('git commit -m "mixed workflow change"');
      evPath = writeEvent(makeEvent());
      res = runGate([`${baseRef}...HEAD`], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');

      // Case 3: sub/package.json only
      execGit(`git reset --hard ${baseRef}`);
      fs.mkdirSync(path.join(testRepoDir, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(testRepoDir, 'sub/package.json'), '{"name":"sub"}\n');
      execGit('git add sub/package.json');
      execGit('git commit -m "nested package.json"');
      evPath = writeEvent(makeEvent());
      res = runGate([`${baseRef}...HEAD`], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');
    });

    it('非免除: package-lock.json の削除 (D)・追加 (A)・種別変更 (T) は FAIL', () => {
      seedRootPackageFiles();
      const baseRef = execGit('git rev-parse HEAD').trim();

      // Deletion (D)
      fs.unlinkSync(path.join(testRepoDir, 'package-lock.json'));
      execGit('git add package-lock.json');
      execGit('git commit -m "delete lockfile"');
      let evPath = writeEvent(makeEvent());
      let res = runGate([`${baseRef}...HEAD`], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');

      // Addition (A)
      execGit('git reset --hard HEAD~1');
      const noLockBase = execGit('git rev-parse HEAD').trim();
      fs.rmSync(path.join(testRepoDir, 'package-lock.json'), { force: true });
      execGit('git rm -f package-lock.json');
      execGit('git commit -m "base without lockfile"');
      const withoutLockRef = execGit('git rev-parse HEAD').trim();
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3}\n'
      );
      execGit('git add package-lock.json');
      execGit('git commit -m "add lockfile"');
      evPath = writeEvent(makeEvent());
      res = runGate([`${withoutLockRef}...HEAD`], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');

      // Type change regular file -> symlink (T)
      execGit(`git reset --hard ${noLockBase}`);
      fs.unlinkSync(path.join(testRepoDir, 'package.json'));
      fs.symlinkSync('src_file.ts', path.join(testRepoDir, 'package.json'));
      execGit('git add package.json');
      execGit('git commit -m "symlink package.json"');
      evPath = writeEvent(makeEvent());
      res = runGate([`${noLockBase}...HEAD`], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('PR body is missing mandatory section(s)');
    });

    it('非免除: ゼロ差分は Gate 1 でブロックされる', () => {
      seedRootPackageFiles();
      const evPath = writeEvent(makeEvent());
      const res = runGate(['HEAD...HEAD'], ciEnv(evPath));
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('Zero diff detected');
    });

    it('非免除: 作成者・フォーク・ブランチ・実行環境・--working-tree・異常 JSON はすべて FAIL', () => {
      seedRootPackageFiles();
      fs.writeFileSync(
        path.join(testRepoDir, 'package.json'),
        '{"name":"test","version":"1.0.1"}\n'
      );
      fs.writeFileSync(
        path.join(testRepoDir, 'package-lock.json'),
        '{"name":"test","lockfileVersion":3,"rev":2}\n'
      );
      execGit('git add package.json package-lock.json');
      execGit('git commit -m "bump deps"');

      const deniedEvents = [
        { label: 'human user', event: makeEvent({ login: 'someone', type: 'User' }) },
        { label: 'other bot', event: makeEvent({ login: 'renovate[bot]', type: 'Bot' }) },
        {
          label: 'spoofed type User',
          event: makeEvent({ login: 'dependabot[bot]', type: 'User' }),
        },
        { label: 'fork PR', event: makeEvent({ headRepoFullName: 'attacker/dining-memory-app' }) },
        { label: 'null head repo', event: makeEvent({ headRepoFullName: null }) },
        { label: 'non-dependabot branch', event: makeEvent({ headRef: 'feat/bump-deps' }) },
        { label: 'bare dependabot prefix', event: makeEvent({ headRef: 'dependabot/' }) },
      ];

      for (const tc of deniedEvents) {
        const evPath = writeEvent(tc.event);
        const res = runGate(['HEAD~1...HEAD'], ciEnv(evPath));
        expect({ label: tc.label, status: res.status }).toEqual({ label: tc.label, status: 1 });
        expect(res.stderr).toContain('PR body is missing mandatory section(s)');
      }

      const validEvPath = writeEvent(makeEvent());

      // Local run (GITHUB_ACTIONS not true)
      const localRes = runGate(['HEAD~1...HEAD', '--pr-body', dependabotBody], {
        GITHUB_ACTIONS: 'false',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: validEvPath,
      });
      expect(localRes.status).toBe(1);
      expect(localRes.stderr).toContain('PR body is missing mandatory section(s)');

      // Non-pull_request event
      const pushRes = runGate(['HEAD~1...HEAD', '--pr-body', dependabotBody], {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: validEvPath,
      });
      expect(pushRes.status).toBe(1);
      expect(pushRes.stderr).toContain('PR body is missing mandatory section(s)');

      // --working-tree mode even with CI env
      const wtRes = runGate(
        ['--working-tree', 'HEAD~1', '--pr-body', dependabotBody],
        ciEnv(validEvPath)
      );
      expect(wtRes.status).toBe(1);
      expect(wtRes.stderr).toContain('PR body is missing mandatory section(s)');

      // Malformed JSON event file (fail-closed)
      fs.writeFileSync(eventFilePath, '{not-valid-json');
      const malformedRes = runGate(
        ['HEAD~1...HEAD', '--pr-body', dependabotBody],
        ciEnv(eventFilePath)
      );
      expect(malformedRes.status).toBe(1);
      expect(malformedRes.stderr).toContain('PR body is missing mandatory section(s)');

      // Nonexistent event path (fail-closed)
      const missingRes = runGate(
        ['HEAD~1...HEAD', '--pr-body', dependabotBody],
        ciEnv(path.join(testRepoDir, 'does-not-exist.json'))
      );
      expect(missingRes.status).toBe(1);
      expect(missingRes.stderr).toContain('PR body is missing mandatory section(s)');
    });

    it('単体テスト: check-dependabot-pr-exemption.cjs の純粋関数が境界ケースを fail-closed で判定する', () => {
      const {
        isDependabotPullRequestEvent,
        parseNameStatusZ,
        isPackageLockOnlyDiff,
        evaluateDependabotExemption,
      } = dependabotExemption;

      expect(isDependabotPullRequestEvent(null)).toBe(false);
      expect(isDependabotPullRequestEvent([])).toBe(false);
      expect(isDependabotPullRequestEvent(makeEvent())).toBe(true);
      expect(
        isDependabotPullRequestEvent(makeEvent({ repoFullName: ' tahosook/dining-memory-app ' }))
      ).toBe(false);

      expect(parseNameStatusZ('')).toEqual([]);
      expect(parseNameStatusZ('M\0package.json\0M\0package-lock.json\0')).toEqual([
        { status: 'M', path: 'package.json' },
        { status: 'M', path: 'package-lock.json' },
      ]);
      expect(parseNameStatusZ('M\0package.json\nother.txt\0')).toEqual([
        { status: 'M', path: 'package.json\nother.txt' },
      ]);
      expect(parseNameStatusZ('M\0package.json')).toBeNull();
      expect(parseNameStatusZ('M\0')).toBeNull();

      expect(isPackageLockOnlyDiff([])).toBe(false);
      expect(isPackageLockOnlyDiff(null)).toBe(false);
      expect(isPackageLockOnlyDiff([{ status: 'M', path: 'package.json' }])).toBe(true);
      expect(isPackageLockOnlyDiff([{ status: 'M', path: 'package-lock.json' }])).toBe(true);
      expect(isPackageLockOnlyDiff([{ status: 'M', path: 'package.json\nother.txt' }])).toBe(false);
      expect(isPackageLockOnlyDiff([{ status: 'M', path: 'package.json ' }])).toBe(false);
      expect(isPackageLockOnlyDiff([{ status: 'D', path: 'package.json' }])).toBe(false);
      expect(isPackageLockOnlyDiff([{ status: 'R100', path: 'package.json' }])).toBe(false);
      expect(isPackageLockOnlyDiff([{ status: 'T', path: 'package.json' }])).toBe(false);

      const silentLogger = { error: () => {} };
      const validEnv = {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: '/mock/event.json',
      };
      const readValidEvent = () => JSON.stringify(makeEvent());

      expect(
        evaluateDependabotExemption({
          targetRef: '--invalid',
          env: validEnv,
          readFileSyncImpl: readValidEvent,
          logger: silentLogger,
        }).exempt
      ).toBe(false);

      expect(
        evaluateDependabotExemption({
          targetRef: 'origin/main\0...HEAD',
          env: validEnv,
          readFileSyncImpl: readValidEvent,
          logger: silentLogger,
        }).exempt
      ).toBe(false);

      expect(
        evaluateDependabotExemption({
          targetRef: 'origin/main...HEAD',
          env: validEnv,
          readFileSyncImpl: readValidEvent,
          execFileSyncImpl: () => {
            throw new Error('git failed');
          },
          logger: silentLogger,
        }).exempt
      ).toBe(false);
    });
  });
});
