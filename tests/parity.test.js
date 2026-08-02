import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { deserializeProject } from '../src/project-codec.js';
import { DocumentState } from '../src/document-state.js';
import { asciiExport } from '../src/ascii-export.js';
import { markdownExport } from '../src/markdown-export.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, 'fixtures');

function readFixture(name) {
  return readFileSync(join(fixturesDir, name), 'utf-8');
}

describe('parity with Python-generated output (estate fixture)', () => {
  const project = deserializeProject(readFixture('estate.json'));
  const documentState = new DocumentState('estate');

  it("asciiExport matches Python's ASCII export exactly, filename included", () => {
    const result = asciiExport(project, documentState);
    expect(result.filename).toBe('estate.txt');
    expect(result.content).toBe(readFixture('estate.txt'));
  });

  it("markdownExport matches Python's Markdown export exactly, filename included", () => {
    const result = markdownExport(project, documentState);
    expect(result.filename).toBe('estate.md');
    expect(result.content).toBe(readFixture('estate.md'));
  });
});
