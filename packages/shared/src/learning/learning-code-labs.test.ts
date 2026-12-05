import { describe, expect, it } from 'vitest';
import { getLearningV2CoursePlan } from './v2.js';

describe('Learning V2 handwritten code labs', () => {
  it('ships a Java environment and real first-program lab in the first Java lesson', () => {
    const plan = getLearningV2CoursePlan(
      'programming',
      'Java 零基础：JDK、IDE 与第一个程序',
    );

    expect(plan.codeLab?.requiredRuntime).toBe('java');
    expect(plan.codeLab?.languages).toEqual(['java']);
    expect(plan.codeLab?.downloadUrl).toContain('adoptium.net');
    expect(plan.codeLab?.practice.starterCode.java).toContain('System.getProperty("java.version")');
    expect(plan.codeLab?.apply.starterCode.java).toContain('public class Main');
    expect(plan.codeLab?.apply.checkpoint).toContain('javac');
    expect(plan.steps[0].example?.code).toContain('javac -version');
    expect(plan.steps[2].example?.code).toContain('public class Main');
  });

  it('ships a runnable algorithm model lab in the first algorithm lesson', () => {
    const plan = getLearningV2CoursePlan(
      'algorithms',
      '算法与数据结构 · 复杂度、正确性与测量：输入规模与大 O',
    );

    expect(plan.codeLab?.practice.defaultLanguage).toBe('javascript');
    expect(plan.codeLab?.practice.starterCode.javascript).toContain('pairChecks');
    expect(plan.codeLab?.apply.starterCode.javascript).toContain('comparisons');
    expect(plan.codeLab?.practice.checkpoint).toContain('n=10');
  });

  it('ships real Node labs across all F0-F1 programming foundation lessons', () => {
    const courseNames = [
      '编程通识 · 计算机、终端与版本控制：操作系统、Shell、PATH 与进程',
      '编程通识 · 计算机、终端与版本控制：文件、权限、编码与日志',
      '编程通识 · 计算机、终端与版本控制：Git 对象、暂存区与提交',
      '编程通识 · 计算机、终端与版本控制：分支、合并与冲突恢复',
      '编程通识 · 计算机、终端与版本控制：包管理器与版本锁定',
      '编程通识 · 计算机、终端与版本控制：编辑器、终端与远程开发',
      '编程通识 · 数据结构与算法基础：复杂度、常数与真实数据规模',
      '编程通识 · 数据结构与算法基础：数组、链表与缓存局部性',
      '编程通识 · 数据结构与算法基础：哈希表、冲突与扩容',
      '编程通识 · 数据结构与算法基础：树、堆、排序与搜索',
      '编程通识 · 数据结构与算法基础：图、遍历与最短路径直觉',
      '编程通识 · 数据结构与算法基础：算法选型与可验证基准',
    ];
    for (const courseName of courseNames) {
      const plan = getLearningV2CoursePlan('programming', courseName);
      expect(plan.codeLab?.requiredRuntime, courseName).toBe('node');
      expect(plan.codeLab?.languages, courseName).toEqual(['javascript']);
      expect(plan.codeLab?.practice.starterCode.javascript, courseName).toContain('console.log');
      expect(plan.codeLab?.apply.starterCode.javascript, courseName).toContain('console.log');
    }
  });
});
