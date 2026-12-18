import type { BuildType, ProjectDetectResult } from '@yan-zhi/shared';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 轻量项目类型探测。
 *
 * 单独拆出，避免 ops-shell 为了探测项目类型把整个 CICD 插件拖进移动端可达闭包。
 */
export function detectProject(projectDir: string): ProjectDetectResult {
  const has = (file: string) => existsSync(join(projectDir, file));
  const hasPomXml = has('pom.xml');
  const hasGradle = has('build.gradle') || has('build.gradle.kts');
  const hasPackageJson = has('package.json');
  const hasDockerfile = has('Dockerfile') || has('docker-compose.yml');

  let isSpringBoot = false;
  if (hasPomXml) {
    try {
      const pom = readFileSync(join(projectDir, 'pom.xml'), 'utf8');
      isSpringBoot = /spring-boot-starter/.test(pom);
    } catch { /* 读取失败按普通 Maven 项目处理 */ }
  }

  let buildTool: ProjectDetectResult['buildTool'] = 'unknown';
  let buildType: BuildType = 'custom-command';
  let recommendedTemplate = 'jar-deploy';

  if (hasPomXml) {
    buildTool = 'maven';
    if (isSpringBoot) {
      buildType = 'maven-jar';
      recommendedTemplate = 'jar-deploy';
    } else {
      buildType = 'maven-scattered';
      recommendedTemplate = 'scattered-deploy';
    }
  } else if (hasGradle) {
    buildTool = 'gradle';
    buildType = 'gradle-jar';
    recommendedTemplate = 'jar-deploy';
  } else if (hasPackageJson) {
    buildTool = 'npm';
    buildType = 'npm-build';
    recommendedTemplate = 'jar-deploy';
  }

  if (hasDockerfile) {
    buildType = 'docker-image';
    recommendedTemplate = 'docker-deploy';
  }

  return {
    buildType,
    buildTool,
    hasDockerfile,
    hasPomXml,
    hasGradle,
    hasPackageJson,
    isSpringBoot,
    recommendedTemplate,
  };
}
