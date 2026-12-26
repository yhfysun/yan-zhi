import express from 'express';
import http from 'node:http';
import { once } from 'node:events';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DesktopAppAdapterService,
  buildInkscapeExportArgv,
  parseBlenderResult,
  parseInkscapeQueryAll,
  type AdapterExec,
  type ExecOutcome,
} from '../src/plugins/desktop-app-adapters/service.js';
import { createDesktopAppAdaptersRouter } from '../src/plugins/desktop-app-adapters/routes.js';
import { buildDesktopAppAdapterTools } from '../src/plugins/desktop-app-adapters/tools.js';

const temporaryRoots: string[] = [];

async function tempRoot(): Promise<string> {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'yz-desktop-adapter-'));
  temporaryRoots.push(directory);
  return directory;
}

function versionResult(app: string): ExecOutcome {
  return app.includes('blender')
    ? { exitCode: 0, stdout: 'Blender 4.3.2\n', stderr: '' }
    : { exitCode: 0, stdout: 'Inkscape 1.4.2 (dcaf...)\n', stderr: '' };
}

function fakeExec(): AdapterExec {
  return vi.fn(async (file, args, options): Promise<ExecOutcome> => {
    if (args[0] === '--version') {
      if (file.includes('inkscape')) return versionResult('inkscape');
      if (file.includes('blender')) return versionResult('blender');
      return { exitCode: 127, stdout: '', stderr: `missing ${file}` };
    }
    if (args[0] === '--query-all') {
      return {
        exitCode: 0,
        stdout: 'rect1,10,20,120,80\nlayer1,0,0,200,300\n',
        stderr: '',
      };
    }
    if (file.includes('inkscape')) {
      const filenameArg = args.find((arg) => arg.startsWith('--export-filename='));
      const output = filenameArg?.slice('--export-filename='.length) || '';
      await fsp.writeFile(output, Buffer.from('fake-inkscape-output'));
      return { exitCode: 0, stdout: '', stderr: '' };
    }
    if (file.includes('blender')) {
      const operation = options?.env?.YZ_BLENDER_OP || '';
      const spec = JSON.parse(Buffer.from(options?.env?.YZ_BLENDER_SPEC || 'e30=', 'base64').toString('utf8'));
      if (operation === 'inspect') {
        return {
          exitCode: 0,
          stdout: `Blender log\n__YZ_BLENDER_RESULT__${JSON.stringify({
            ok: true,
            operation: 'inspect',
            blenderVersion: '4.3.2',
            counts: { objects: 1, meshes: 1 },
          })}\n`,
          stderr: '',
        };
      }
      if (operation === 'render') {
        await fsp.writeFile(spec.output, Buffer.from([137, 80, 78, 71]));
        return {
          exitCode: 0,
          stdout: `__YZ_BLENDER_RESULT__${JSON.stringify({ ok: true, operation: 'render', engine: 'BLENDER_WORKBENCH' })}\n`,
          stderr: '',
        };
      }
      if (operation === 'export_glb') {
        await fsp.writeFile(spec.output, Buffer.from('glTF fake binary'));
        return {
          exitCode: 0,
          stdout: `__YZ_BLENDER_RESULT__${JSON.stringify({ ok: true, operation: 'export_glb' })}\n`,
          stderr: '',
        };
      }
    }
    return { exitCode: 1, stdout: '', stderr: 'unexpected invocation' };
  });
}

function serviceWithEnv(exec: AdapterExec, env: NodeJS.ProcessEnv, root?: string): DesktopAppAdapterService {
  return new DesktopAppAdapterService({
    platform: 'win32',
    env,
    exec,
    fileExists: (file) => {
      if (file.includes('fake-')) return true;
      return root ? file.startsWith(root) : false;
    },
    readDirectoryNames: () => [],
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryRoots.splice(0).map((directory) => fsp.rm(directory, { recursive: true, force: true })));
});

describe('桌面专业软件适配器服务', () => {
  it('探测真实版本并解析 Inkscape query-all 与 Blender JSON 标记', async () => {
    const service = serviceWithEnv(fakeExec(), {
      YZ_INKSCAPE_PATH: 'fake-inkscape',
      YZ_BLENDER_PATH: 'fake-blender',
    });
    const status = await service.status();
    expect(status.catalog.map((item) => item.id)).toEqual(['threemf', 'inkscape', 'blender']);
    expect(status.catalog.every((item) => item.autoInstall === false)).toBe(true);
    expect(status.adapters).toMatchObject([
      { id: 'inkscape', installed: true, version: '1.4.2', source: 'env' },
      { id: 'blender', installed: true, version: '4.3.2', source: 'env' },
    ]);
    expect(parseInkscapeQueryAll('rect1,10,20,120,80\n').objects).toEqual([
      { id: 'rect1', x: 10, y: 20, width: 120, height: 80 },
    ]);
    expect(parseBlenderResult('log\n__YZ_BLENDER_RESULT__{"ok":true,"operation":"inspect"}\n')).toEqual({
      ok: true,
      operation: 'inspect',
    });
  });

  it('Inkscape 查询/导出使用固定 argv，并对输出做存在性与非空校验', async () => {
    const root = await tempRoot();
    const input = path.join(root, 'drawing.svg');
    const output = path.join(root, 'out', 'drawing.png');
    await fsp.writeFile(input, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const exec = fakeExec();
    const service = serviceWithEnv(exec, { YZ_INKSCAPE_PATH: 'fake-inkscape' }, root);

    const inspected = await service.inspectInkscape(input);
    expect(inspected.objects).toHaveLength(2);

    const exported = await service.exportInkscape(input, output, {
      format: 'png',
      area: 'drawing',
      dpi: 144,
      width: 800,
      height: 600,
      backgroundOpacity: 0,
    });
    expect(exported).toMatchObject({ format: 'png', outputPath: output });
    expect(await fsp.readFile(output, 'utf8')).toBe('fake-inkscape-output');
    const exportCall = vi.mocked(exec).mock.calls.find((call) => call[1].some((arg) => arg.startsWith('--export-type=')));
    expect(exportCall?.[1]).toEqual([
      '--export-type=png',
      expect.stringMatching(/^--export-filename=.*\.tmp\.png$/),
      '--export-area-drawing',
      '--export-dpi=144',
      '--export-width=800',
      '--export-height=600',
      '--export-background-opacity=0',
      input,
    ]);
    expect(buildInkscapeExportArgv('/in.svg', '/out.pdf', { format: 'pdf' })).toEqual([
      '--export-type=pdf',
      '--export-filename=/out.pdf',
      '/in.svg',
    ]);
  });

  it('Blender 检查、静帧渲染和 GLB 导出只接受真实非空产物', async () => {
    const root = await tempRoot();
    const input = path.join(root, 'scene.blend');
    const png = path.join(root, 'out', 'scene.png');
    const glb = path.join(root, 'out', 'scene.glb');
    await fsp.writeFile(input, 'fake blend');
    const exec = fakeExec();
    const service = serviceWithEnv(exec, { YZ_BLENDER_PATH: 'fake-blender' }, root);

    const inspected = await service.inspectBlender(input);
    expect(inspected.result.counts).toEqual({ objects: 1, meshes: 1 });

    const rendered = await service.renderBlender(input, png, {
      engine: 'workbench',
      width: 1280,
      height: 720,
      samples: 32,
      frame: 12,
      camera: 'Camera',
      transparent: true,
    });
    expect(rendered.bytes).toBe(4);
    expect(await fsp.readFile(png)).toEqual(Buffer.from([137, 80, 78, 71]));

    const exported = await service.exportBlenderGlb(input, glb, { selectionOnly: true });
    expect(exported.bytes).toBeGreaterThan(0);
    expect(await fsp.readFile(glb, 'utf8')).toBe('glTF fake binary');
    const renderCall = vi.mocked(exec).mock.calls.find((call) => call[2]?.env?.YZ_BLENDER_OP === 'render');
    const spec = JSON.parse(Buffer.from(renderCall?.[2]?.env?.YZ_BLENDER_SPEC || 'e30=', 'base64').toString('utf8'));
    expect(spec).toMatchObject({
      engine: 'workbench',
      width: 1280,
      height: 720,
      samples: 32,
      frame: 12,
      camera: 'Camera',
      transparent: true,
    });
    expect(renderCall?.[1].slice(0, 4)).toEqual(['--background', '--disable-autoexec', input, '--python-expr']);
  });

  it('缺失真实软件时返回安装提示，不伪造结果', async () => {
    const exec: AdapterExec = vi.fn(async () => ({ exitCode: 127, stdout: '', stderr: 'not found' }));
    const service = serviceWithEnv(exec, {});
    const status = await service.status();
    expect(status.adapters.every((item) => item.installed === false)).toBe(true);
    await expect(service.inspectInkscape('C:\\missing.svg')).rejects.toThrow('Inkscape 未安装或不可执行');
    await expect(service.inspectBlender('C:\\missing.blend')).rejects.toThrow('Blender 未安装或不可执行');
  });
});

describe('桌面专业软件适配器路由与工具', () => {
  it('HTTP 路由返回状态并执行真实命令封装', async () => {
    const root = await tempRoot();
    const input = path.join(root, 'drawing.svg');
    const output = path.join(root, 'out.pdf');
    await fsp.writeFile(input, '<svg/>');
    const service = serviceWithEnv(fakeExec(), { YZ_INKSCAPE_PATH: 'fake-inkscape' }, root);
    const app = express();
    app.use(express.json());
    app.use('/api/plugin/desktop-app-adapters', createDesktopAppAdaptersRouter(service));
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('invalid test server');
    const base = `http://127.0.0.1:${address.port}/api/plugin/desktop-app-adapters`;
    try {
      const status = await fetch(`${base}/status`).then((response) => response.json()) as any;
      expect(status.adapters[0]).toMatchObject({ id: 'inkscape', installed: true });
      const exported = await fetch(`${base}/inkscape/export`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inputPath: input, outputPath: output, format: 'pdf' }),
      });
      expect(exported.status).toBe(200);
      expect(await exported.json()).toMatchObject({ ok: true, format: 'pdf' });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });

  it('AI 工具把相对路径解析到会话工作区，默认输出到中间产物，并拒绝托管网络版', async () => {
    const workspace = await tempRoot();
    const intermediate = path.join(workspace, '.yan-zhi', 'tasks', 'conv', 'intermediate');
    const input = path.join(workspace, 'drawing.svg');
    await fsp.writeFile(input, '<svg/>');
    const service = serviceWithEnv(fakeExec(), { YZ_INKSCAPE_PATH: 'fake-inkscape' }, workspace);
    const tools = new Map(buildDesktopAppAdapterTools(service).map((tool) => [tool.name, tool]));

    const exported = await tools.get('inkscape_export')!.execute({ path: 'drawing.svg', format: 'png' }, {
      workspaceDir: workspace,
      artifactDirs: { intermediate },
      executionProfile: 'local_desktop',
    });
    expect(exported.isError).toBe(false);
    expect(JSON.parse(exported.content[0].text).outputPath).toBe(path.join(intermediate, 'drawing.png'));

    const hosted = await tools.get('desktop_app_adapter_status')!.execute({}, {
      executionProfile: 'hosted_network',
    });
    expect(hosted.isError).toBe(true);
    expect(hosted.content[0].text).toContain('托管网络版');
  });
});
