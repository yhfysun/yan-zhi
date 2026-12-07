import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const VIEW = readFileSync(resolve(__dirname, 'LearningV2.vue'), 'utf8');

describe('learning to visual-learning handoff', () => {
  it('keeps learning mode intact and only links relevant visual subjects', () => {
    expect(VIEW).not.toContain("import VisualLearningMode from '../components/learning/visual/VisualLearningMode.vue'");
    expect(VIEW).toContain('const visualLearningAvailable = computed');
    expect(VIEW).toContain('visualLearningSubjectForKey(selectedSubjectKey.value)');
    expect(VIEW).toContain('data-learning-visual-entry');
  });

  it('carries subject, course and return context into the standalone route', () => {
    expect(VIEW).toContain("path: '/visual-learning'");
    expect(VIEW).toMatch(/subject:\s*selectedSubjectKey\.value/);
    expect(VIEW).toMatch(/course:\s*selectedCourseName\.value/);
    expect(VIEW).toContain("from: 'learning'");
  });
});
