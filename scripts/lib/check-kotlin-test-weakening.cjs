#!/usr/bin/env node
'use strict';

const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Strips Kotlin/Java comments (line comments and nested block comments) and
 * string/char literals while preserving line numbers (newlines are kept intact).
 */
function stripKotlinCommentsAndStrings(source) {
  const out = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Line comment // ...
    if (ch === '/' && next === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < len && source[i] !== '\n') {
        out.push(source[i] === '\r' ? '\r' : ' ');
        i += 1;
      }
      continue;
    }

    // Block comment /* ... */ (Kotlin supports nested block comments)
    if (ch === '/' && next === '*') {
      let depth = 1;
      out.push(' ', ' ');
      i += 2;
      while (i < len && depth > 0) {
        if (source[i] === '/' && source[i + 1] === '*') {
          depth += 1;
          out.push(' ', ' ');
          i += 2;
        } else if (source[i] === '*' && source[i + 1] === '/') {
          depth -= 1;
          out.push(' ', ' ');
          i += 2;
        } else {
          out.push(source[i] === '\n' || source[i] === '\r' ? source[i] : ' ');
          i += 1;
        }
      }
      continue;
    }

    // Raw string literal """ ... """
    if (ch === '"' && next === '"' && source[i + 2] === '"') {
      out.push(' ', ' ', ' ');
      i += 3;
      while (i < len) {
        if (source[i] === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
          out.push(' ', ' ', ' ');
          i += 3;
          break;
        }
        out.push(source[i] === '\n' || source[i] === '\r' ? source[i] : ' ');
        i += 1;
      }
      continue;
    }

    // Regular string literal "..."
    if (ch === '"') {
      out.push(' ');
      i += 1;
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          out.push(' ', source[i + 1] === '\n' || source[i + 1] === '\r' ? source[i + 1] : ' ');
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          out.push(' ');
          i += 1;
          break;
        }
        if (source[i] === '\n') {
          out.push('\n');
          i += 1;
          break;
        }
        out.push(source[i] === '\r' ? '\r' : ' ');
        i += 1;
      }
      continue;
    }

    // Char literal '...'
    if (ch === "'") {
      out.push(' ');
      i += 1;
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          out.push(' ', source[i + 1] === '\n' || source[i + 1] === '\r' ? source[i + 1] : ' ');
          i += 2;
          continue;
        }
        if (source[i] === "'") {
          out.push(' ');
          i += 1;
          break;
        }
        if (source[i] === '\n') {
          out.push('\n');
          i += 1;
          break;
        }
        out.push(source[i] === '\r' ? '\r' : ' ');
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineNumber(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return hi + 1;
}

function rangeTouchesAddedLine(lineStarts, startOffset, endOffset, addedLines) {
  const startLine = offsetToLineNumber(lineStarts, startOffset);
  const endLine = offsetToLineNumber(lineStarts, Math.max(startOffset, endOffset - 1));
  for (let line = startLine; line <= endLine; line += 1) {
    if (addedLines.has(line)) {
      return { touched: true, line };
    }
  }
  return { touched: false, line: startLine };
}

function parseAddedLineNumbers(unifiedZeroDiff) {
  const added = new Set();
  const hunkRegex = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;
  let match;
  while ((match = hunkRegex.exec(unifiedZeroDiff)) !== null) {
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    for (let i = 0; i < count; i += 1) {
      added.add(start + i);
    }
  }
  return added;
}

/**
 * Finds direct (@Ignore, @org.junit.Ignore, @kotlin.test.Ignore) and
 * import-aliased (`import org.junit.Ignore as Alias` + `@Alias`) test skips.
 */
function findKotlinWeakeningViolations({ relPath, targetContent, addedLineNumbers }) {
  const violations = [];
  if (addedLineNumbers.size === 0) {
    return violations;
  }

  const stripped = stripKotlinCommentsAndStrings(targetContent);
  const lineStarts = buildLineStarts(stripped);
  const rawLines = targetContent.split(/\r?\n/);

  const pushViolation = (lineNo, reason) => {
    const snippet = (rawLines[lineNo - 1] || '').trim();
    violations.push(`${relPath}:${lineNo}: ${reason} (${snippet})`);
  };

  // 1. Direct or FQN @Ignore / @org.junit.Ignore / @kotlin.test.Ignore on added lines
  const directIgnoreRegex = /@\s*(?:(?:org\s*\.\s*junit|kotlin\s*\.\s*test)\s*\.\s*)?Ignore\b/g;
  let match;
  while ((match = directIgnoreRegex.exec(stripped)) !== null) {
    const hit = rangeTouchesAddedLine(
      lineStarts,
      match.index,
      match.index + match[0].length,
      addedLineNumbers
    );
    if (hit.touched) {
      pushViolation(hit.line, 'direct Kotlin/JUnit Ignore annotation added');
    }
  }

  // 2. Import alias correspondence: `import org.junit.Ignore as Alias` <-> `@Alias`
  const importRegex =
    /\bimport\s+(?:org\s*\.\s*junit|kotlin\s*\.\s*test)\s*\.\s*Ignore\s+as\s+(`[^`\r\n]+`|[A-Za-z_][A-Za-z0-9_]*)/g;

  const aliases = [];
  while ((match = importRegex.exec(stripped)) !== null) {
    const rawAlias = match[1];
    const cleanAlias =
      rawAlias.startsWith('`') && rawAlias.endsWith('`') ? rawAlias.slice(1, -1) : rawAlias;
    const importHit = rangeTouchesAddedLine(
      lineStarts,
      match.index,
      match.index + match[0].length,
      addedLineNumbers
    );
    aliases.push({
      rawAlias,
      cleanAlias,
      importAdded: importHit.touched,
      importLine: importHit.line,
    });
  }

  for (const aliasInfo of aliases) {
    const escapedClean = escapeRegExp(aliasInfo.cleanAlias);
    const annotationRegex = new RegExp(
      `@\\s*(?:\\\`${escapedClean}\\\`|${escapedClean}\\b)`,
      'g'
    );
    while ((match = annotationRegex.exec(stripped)) !== null) {
      const annHit = rangeTouchesAddedLine(
        lineStarts,
        match.index,
        match.index + match[0].length,
        addedLineNumbers
      );
      if (annHit.touched) {
        pushViolation(
          annHit.line,
          `aliased JUnit Ignore annotation (@${aliasInfo.cleanAlias}) added`
        );
      } else if (aliasInfo.importAdded) {
        pushViolation(
          aliasInfo.importLine,
          `aliased import for JUnit Ignore (as ${aliasInfo.cleanAlias}) wired to @${aliasInfo.cleanAlias}`
        );
      }
    }
  }

  return violations;
}

function resolveTargetHeadRef(targetRef) {
  if (targetRef.includes('...')) {
    const parts = targetRef.split('...');
    return parts[1] || 'HEAD';
  }
  if (targetRef.includes('..')) {
    const parts = targetRef.split('..');
    return parts[1] || 'HEAD';
  }
  return null;
}

function inspectRepoKotlinTests({ rootDir, targetRef, workingTree = false }) {
  const changedRaw = cp.execFileSync(
    'git',
    [
      '-C',
      rootDir,
      'diff',
      '--name-only',
      '--diff-filter=ACMR',
      targetRef,
      '--',
      'android/app/src/test/*',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const changedFiles = changedRaw
    .split(/\r?\n/)
    .map(f => f.trim())
    .filter(f => f && (f.endsWith('.kt') || f.endsWith('.kts') || f.endsWith('.java')));

  if (changedFiles.length === 0) {
    return [];
  }

  const headRef = workingTree ? null : resolveTargetHeadRef(targetRef);
  const allViolations = [];

  for (const relPath of changedFiles) {
    const diffOutput = cp.execFileSync(
      'git',
      ['-C', rootDir, 'diff', '-U0', targetRef, '--', relPath],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const addedLineNumbers = parseAddedLineNumbers(diffOutput);
    if (addedLineNumbers.size === 0) {
      continue;
    }

    const targetContent = headRef
      ? cp.execFileSync('git', ['-C', rootDir, 'show', `${headRef}:${relPath}`], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : fs.readFileSync(path.join(rootDir, relPath), 'utf8');

    const violations = findKotlinWeakeningViolations({
      relPath,
      targetContent,
      addedLineNumbers,
    });
    allViolations.push(...violations);
  }

  return allViolations;
}

function parseCliArgs(argv) {
  let rootDir = process.cwd();
  let targetRef = '';
  let workingTree = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && argv[i + 1]) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--target' && argv[i + 1]) {
      targetRef = argv[i + 1];
      i += 1;
    } else if (arg === '--working-tree') {
      workingTree = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!targetRef) {
    throw new Error('--target <git-ref> is required');
  }

  return { rootDir, targetRef, workingTree };
}

function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`❌ [GATE ERROR] ${error.message}`);
    process.exit(1);
  }

  try {
    const violations = inspectRepoKotlinTests(options);
    if (violations.length > 0) {
      for (const v of violations) {
        console.log(v);
      }
      process.exit(2);
    }
    process.exit(0);
  } catch (error) {
    console.error(`❌ [GATE ERROR] Kotlin test inspection failed: ${error.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  stripKotlinCommentsAndStrings,
  parseAddedLineNumbers,
  findKotlinWeakeningViolations,
  inspectRepoKotlinTests,
};
