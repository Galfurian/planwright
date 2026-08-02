import { describe, it, expect } from 'vitest';
import { restoreInitialDocument } from '../src/restore-initial-document.js';
import { Project } from '../src/model.js';
import { serializeProject } from '../src/project-codec.js';

describe('restoreInitialDocument', () => {
  it('no draft -> a blank Project.new(), not dirty, restored false', () => {
    const result = restoreInitialDocument(null);
    expect(result.project.activeMap.cols).toBe(80);
    expect(result.project.activeMap.rows).toBe(24);
    expect(result.documentState.stem).toBe('floorplan');
    expect(result.dirty).toBe(false);
    expect(result.cleanSnapshot).toBe(serializeProject(result.project));
    expect(result.restored).toBe(false);
    expect(result.restoreError).toBeNull();
  });

  it('a clean valid draft restores clean, with a canonical clean snapshot', () => {
    const original = Project.new(20, 10, 'floor0');
    const text = serializeProject(original);
    const result = restoreInitialDocument({ text, stem: 'estate', dirty: false });
    expect(result.project.activeMap.cols).toBe(20);
    expect(result.documentState.stem).toBe('estate');
    expect(result.dirty).toBe(false);
    expect(result.cleanSnapshot).toBe(serializeProject(result.project));
    expect(result.restored).toBe(true);
    expect(result.restoreError).toBeNull();
  });

  it('a dirty valid draft restores dirty, with the null clean-snapshot sentinel', () => {
    const original = Project.new(20, 10, 'floor0');
    const text = serializeProject(original);
    const result = restoreInitialDocument({ text, stem: 'estate', dirty: true });
    expect(result.dirty).toBe(true);
    expect(result.cleanSnapshot).toBeNull();
    expect(result.restored).toBe(true);
    expect(result.restoreError).toBeNull();
  });

  it('a multi-dot stem stays intact (the plain constructor, not fromFilename)', () => {
    const original = Project.new(10, 10, 'floor0');
    const text = serializeProject(original);
    const result = restoreInitialDocument({ text, stem: 'my.project', dirty: false });
    expect(result.documentState.stem).toBe('my.project');
  });

  it('a draft whose text fails deserializeProject falls back to blank with restoreError set', () => {
    const result = restoreInitialDocument({
      text: 'not valid json{{{',
      stem: 'estate',
      dirty: true,
    });
    expect(result.project.activeMap.cols).toBe(80);
    expect(result.dirty).toBe(false);
    expect(result.restored).toBe(false);
    expect(result.restoreError).toBe('invalid-project');
  });
});
