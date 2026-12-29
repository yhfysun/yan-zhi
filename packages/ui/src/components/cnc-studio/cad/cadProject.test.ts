import { describe, expect, it } from 'vitest';
import {
  addProjectConfiguration,
  applyConfigurationToCadDocument,
  createDefaultModelingProject,
  diffCadFeatureNumericOverrides,
  effectiveProjectPartDocument,
  normalizeModelingProject,
  projectSummary,
  solveProjectSketch,
  updateProjectConfiguration,
} from './cadProject';
import {
  createCircleExtrude,
  createDefaultCadDocument,
} from './cadDocument';

describe('建模项目 v2', () => {
  it('默认项目包含零件、草图、配置、装配和工程图', () => {
    const project = createDefaultModelingProject('测试工程');
    expect(project.format).toBe('yanzhi.modeling.project');
    expect(project.version).toBe(2);
    expect(projectSummary(project)).toMatchObject({
      partCount: 1,
      sketchCount: 1,
      assemblyCount: 1,
      drawingCount: 1,
      configurationCount: 1,
    });
    expect(project.assemblies[0].assembly.components[0].partId).toBe(project.parts[0].id);
    expect(project.drawings[0].sheet.views.length).toBe(4);
  });

  it('旧 CAD 文档和旧建模工作室项目可迁移到 v2', () => {
    const legacyCad = createDefaultCadDocument();
    const migrated = normalizeModelingProject(legacyCad);
    expect(migrated?.version).toBe(2);
    expect(migrated?.parts[0].cad.features).toHaveLength(1);

    const legacyWorkspace = {
      format: 'yanzhi.modeling-studio.project',
      version: 1,
      title: '旧项目',
      activeDomain: 'cad',
      cad: legacyCad,
      freeModel: null,
    };
    const normalized = normalizeModelingProject(legacyWorkspace);
    expect(normalized?.name).toBe('旧项目');
    expect(normalized?.parts[0].cad.features[0].kind).toBe('extrude');
  });

  it('配置覆盖可改尺寸、改新增特征参数并压制特征，不污染基础文档', () => {
    const project = createDefaultModelingProject();
    const base = project.parts[0].cad;
    const added = addProjectConfiguration(project, '加厚版');
    const featureId = base.features[0].id;
    const configured = updateProjectConfiguration(added.project, added.configuration.id, {
      overrides: [{ featureId, path: 'depthMm', value: 16 }],
    });
    expect(base.features[0].kind === 'extrude' && base.features[0].depthMm).toBe(8);
    const effective = effectiveProjectPartDocument(configured);
    expect(effective.features[0]).toMatchObject({ depthMm: 16 });

    const suppressed = updateProjectConfiguration(configured, added.configuration.id, {
      suppressedFeatureIds: [featureId],
    });
    expect(applyConfigurationToCadDocument(
      configured.parts[0].cad,
      suppressed.configurations.find((item) => item.id === added.configuration.id),
    ).features).toHaveLength(0);
  });

  it('编辑非默认配置时可以把数字差异收集为覆盖项', () => {
    const project = createDefaultModelingProject();
    const before = createDefaultCadDocument();
    const after = {
      ...before,
      features: [
        { ...before.features[0], depthMm: 18 },
        createCircleExtrude({ radiusMm: 5, operation: 'cut' }),
      ],
    };
    const overrides = diffCadFeatureNumericOverrides(before, after);
    expect(overrides).toContainEqual({
      featureId: before.features[0].id,
      path: 'depthMm',
      value: 18,
    });
  });

  it('项目内草图求解结果写回对应草图条目', () => {
    const project = createDefaultModelingProject();
    const solved = solveProjectSketch(project);
    expect(solved.sketches[0].sketch.points).toHaveLength(4);
  });
});
