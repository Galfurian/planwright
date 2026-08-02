import { describe, it, expect } from 'vitest';
import { Project } from '../src/model.js';
import { DocumentState, DEFAULT_STEM } from '../src/document-state.js';

describe('DocumentState', () => {
  it('defaults to the "floorplan" stem for a new document', () => {
    const state = new DocumentState();
    expect(state.stem).toBe(DEFAULT_STEM);
    expect(state.stem).toBe('floorplan');
  });

  it('derives the stem from an opened filename', () => {
    const state = DocumentState.fromFilename('estate.json');
    expect(state.stem).toBe('estate');
  });

  it('strips only the last extension, matching Path.stem', () => {
    const state = DocumentState.fromFilename('estate.floor0.json');
    expect(state.stem).toBe('estate.floor0');
  });

  it('a leading dot with no other dot is not an extension (matches Path(".bashrc").stem)', () => {
    // Verified directly against Python: Path(".bashrc").stem == ".bashrc"
    // — a dot only at position 0 doesn't count as an extension separator.
    const state = DocumentState.fromFilename('.bashrc');
    expect(state.stem).toBe('.bashrc');
  });

  it('two leading dots: the last one still counts as a separator (matches Path("..json").stem == ".")', () => {
    const state = DocumentState.fromFilename('..json');
    expect(state.stem).toBe('.');
  });

  it('strips directory components, matching Path(fullpath).stem', () => {
    const state = DocumentState.fromFilename('/home/user/projects/estate.json');
    expect(state.stem).toBe('estate');
  });

  it('strips Windows-style directory components too', () => {
    const state = DocumentState.fromFilename('C:\\projects\\estate.json');
    expect(state.stem).toBe('estate');
  });

  it('single-map export keeps the bare stem', () => {
    const project = Project.new(10, 5, 'floor0');
    const state = new DocumentState('estate');
    expect(state.exportName(project, '.txt')).toBe('estate.txt');
    expect(state.exportName(project, '.md')).toBe('estate.md');
  });

  it('multi-map export includes the active map name', () => {
    const project = Project.new(10, 5, 'floor0');
    project.addMap('garden', 10, 5);
    const state = new DocumentState('estate');
    expect(state.exportName(project, '.txt')).toBe('estate.floor0.txt');
    project.switch('garden');
    expect(state.exportName(project, '.txt')).toBe('estate.garden.txt');
  });

  it('the Markdown title always includes the map name, regardless of map count', () => {
    const project = Project.new(10, 5, 'floor0');
    const state = new DocumentState('estate');
    expect(state.markdownTitle(project)).toBe('estate — floor0');
    project.addMap('garden', 10, 5);
    project.switch('garden');
    expect(state.markdownTitle(project)).toBe('estate — garden');
  });

  it('exportName/markdownTitle accept an explicit plan, without switching the active map', () => {
    const project = Project.new(10, 5, 'floor0');
    project.addMap('garden', 10, 5);
    const state = new DocumentState('estate');
    const garden = project.getMap('garden');
    expect(state.exportName(project, '.md', garden)).toBe('estate.garden.md');
    expect(state.markdownTitle(project, garden)).toBe('estate — garden');
    expect(project.active).toBe('floor0'); // untouched
  });
});
