import { Router, type Request, type Response } from 'express';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';

const router = Router();
router.use(authMiddleware);
const execFileAsync = promisify(execFile);

function blenderCandidates(): Array<{ executable: string; source: string }> {
  const candidates: Array<{ executable: string; source: string }> = [];
  const explicit = String(process.env.YZ_BLENDER_PATH || '').trim();
  if (explicit) candidates.push({ executable: explicit, source: 'env' });
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  if (process.platform === 'win32') {
    for (const root of [
      path.join(programFiles, 'Blender Foundation'),
      path.join(programFilesX86, 'Blender Foundation'),
    ]) {
      if (!existsSync(root)) continue;
      try {
        for (const directory of readdirSync(root, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^Blender\b/i.test(entry.name))
          .map((entry) => entry.name)
          .sort()
          .reverse()) {
          candidates.push({
            executable: path.join(root, directory, 'blender.exe'),
            source: 'known-location',
          });
        }
      } catch {
        // The PATH candidates below remain available.
      }
    }
    candidates.push({ executable: 'blender.exe', source: 'path' });
    candidates.push({ executable: 'blender', source: 'path' });
  } else if (process.platform === 'darwin') {
    candidates.push({ executable: '/Applications/Blender.app/Contents/MacOS/Blender', source: 'known-location' });
    candidates.push({ executable: 'blender', source: 'path' });
  } else {
    candidates.push({ executable: '/usr/bin/blender', source: 'known-location' });
    candidates.push({ executable: '/usr/local/bin/blender', source: 'known-location' });
    candidates.push({ executable: '/snap/bin/blender', source: 'known-location' });
    candidates.push({ executable: 'blender', source: 'path' });
  }
  return candidates;
}

async function detectBlender(): Promise<{
  installed: boolean;
  executable?: string;
  version?: string;
  source?: string;
  hint: string;
}> {
  for (const candidate of blenderCandidates()) {
    if (candidate.source === 'known-location' && !existsSync(candidate.executable)) continue;
    try {
      const { stdout, stderr } = await execFileAsync(candidate.executable, ['--version'], {
        timeout: 6000,
        windowsHide: true,
      });
      const output = `${stdout}\n${stderr}`;
      const version = /Blender\s+([0-9]+(?:\.[0-9]+){1,3})/i.exec(output)?.[1] || '';
      return {
        installed: true,
        executable: candidate.executable,
        version,
        source: candidate.source,
        hint: '',
      };
    } catch {
      // Continue to the next real executable candidate.
    }
  }
  return {
    installed: false,
    hint: '请安装 Blender，或通过 YZ_BLENDER_PATH 指定 blender 可执行文件。',
  };
}

router.get('/capabilities', async (req: Request, res: Response) => {
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (isHostedNetworkProfile(profile)) {
    res.json({
      data: {
        localOnly: true,
        blender: {
          installed: false,
          hint: 'Blender 烘焙只在桌面客户端或本机后端可用',
        },
      },
    });
    return;
  }
  try {
    const blender = await detectBlender();
    res.json({
      data: {
        localOnly: true,
        blender,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : String(error),
      code: 'DESIGN_SHOWCASE_CAPABILITY_FAILED',
    });
  }
});

export default router;
