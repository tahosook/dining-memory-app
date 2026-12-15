/// <reference types="node" />
import path from 'path';

interface CheckDocsModule {
  getActiveMarkdownFiles: () => string[];
  getCanonicalDocsFromIndex: () => Array<{ relPath: string }>;
  run: (options?: { silent?: boolean }) => {
    exitCode: number;
    errors: unknown[];
    warnings: unknown[];
  };
}

const checkDocs = require('../scripts/check-docs.cjs') as CheckDocsModule;

describe('check-docs.cjs', () => {
  it('getActiveMarkdownFiles に scripts/README.md とルート文書・docs 配下が含まれる', () => {
    const files = checkDocs
      .getActiveMarkdownFiles()
      .map(filePath => path.relative(path.resolve(__dirname, '..'), filePath).replace(/\\/g, '/'));

    expect(files).toContain('AGENTS.md');
    expect(files).toContain('README.md');
    expect(files).toContain('scripts/README.md');
    expect(files).toContain('docs/engineering/context-map.md');
    expect(files.some(file => file.startsWith('docs/deprecated/'))).toBe(false);
    expect(files.some(file => file.startsWith('docs/working/'))).toBe(false);
  });

  it('現行リポジトリのドキュメント整合性チェックがエラー・警告なしで通過する', () => {
    const result = checkDocs.run({ silent: true });
    expect(result.exitCode).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
