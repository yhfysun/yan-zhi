import AdmZip from 'adm-zip';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  threemfInspectTool,
  threemfRepairTool,
} from '../src/plugins/cnc-studio/threemf-tools.js';

const temporaryRoots: string[] = [];

async function tempRoot(): Promise<string> {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'yz-threemf-tool-'));
  temporaryRoots.push(directory);
  return directory;
}

function cubeThreeMf(): Buffer {
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources><object id="1" name="cube" type="model"><mesh>
    <vertices>
      <vertex x="-5" y="-5" z="-5"/><vertex x="5" y="-5" z="-5"/>
      <vertex x="5" y="5" z="-5"/><vertex x="-5" y="5" z="-5"/>
      <vertex x="-5" y="-5" z="5"/><vertex x="5" y="-5" z="5"/>
      <vertex x="5" y="5" z="5"/><vertex x="-5" y="5" z="5"/>
    </vertices>
    <triangles>
      <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/>
      <triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>
      <triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/>
      <triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/>
      <triangle v1="0" v2="4" v3="7"/><triangle v1="0" v2="7" v3="3"/>
      <triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>
    </triangles>
  </mesh></object></resources><build><item objectid="1"/></build>
</model>`;
  const zip = new AdmZip();
  zip.addFile('3D/3dmodel.model', Buffer.from(model, 'utf8'));
  return zip.toBuffer();
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((directory) => fsp.rm(directory, { recursive: true, force: true })));
});

describe('CNC Studio 3MF tools', () => {
  it('读取真实本地 3MF，并把修复结果写到会话中间产物目录', async () => {
    const workspace = await tempRoot();
    const intermediate = path.join(workspace, '.yan-zhi', 'tasks', 'conv-1', 'intermediate');
    const input = path.join(workspace, 'cube.3mf');
    const original = cubeThreeMf();
    await fsp.writeFile(input, original);

    const inspected = await threemfInspectTool.execute({ path: 'cube.3mf', axis: 2 }, {
      workspaceDir: workspace,
      executionProfile: 'local_desktop',
    });
    expect(inspected.isError).toBe(false);
    const payload = JSON.parse(inspected.content[0].text);
    expect(payload.inspection.objects[0]).toMatchObject({
      watertight: true,
      vertexCount: 8,
      faceCount: 12,
    });

    const repaired = await threemfRepairTool.execute({ path: 'cube.3mf' }, {
      workspaceDir: workspace,
      artifactDirs: { intermediate },
      executionProfile: 'local_desktop',
    });
    expect(repaired.isError).toBe(false);
    const output = JSON.parse(repaired.content[0].text).outputPath as string;
    expect(output).toBe(path.join(intermediate, 'cube.repaired.3mf'));
    expect(await fsp.readFile(input)).toEqual(original);
    expect((await fsp.stat(output)).size).toBeGreaterThan(0);
  });

  it('拒绝托管网络版和覆盖输入文件', async () => {
    const workspace = await tempRoot();
    const input = path.join(workspace, 'cube.3mf');
    await fsp.writeFile(input, cubeThreeMf());

    const hosted = await threemfInspectTool.execute({ path: 'cube.3mf' }, {
      workspaceDir: workspace,
      executionProfile: 'hosted_network',
    });
    expect(hosted.isError).toBe(true);
    expect(hosted.content[0].text).toContain('托管网络版');

    const overwrite = await threemfRepairTool.execute({
      path: 'cube.3mf',
      outputPath: 'cube.3mf',
    }, {
      workspaceDir: workspace,
      executionProfile: 'local_desktop',
    });
    expect(overwrite.isError).toBe(true);
    expect(overwrite.content[0].text).toContain('不能覆盖输入');
  });
});
