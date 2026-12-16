import fs from 'node:fs';
import path from 'node:path';

export interface DetectedEngine {
  version: string;
  path: string;
  kind: 'external-unity' | 'external-unreal' | 'external-cocos' | 'external-godot';
}

export interface ExternalEngineDetection {
  unity: DetectedEngine[];
  unreal: DetectedEngine[];
  cocos: DetectedEngine[];
  godot: DetectedEngine[];
  checkedRoots: string[];
}

function expandEnv(p: string): string {
  return p.replace(/%([^%]+)%/g, (_, name) => process.env[name] ?? `%${name}%`);
}

function findUnityEditors(): { engines: DetectedEngine[]; roots: string[] } {
  const roots: string[] = [];
  const engines: DetectedEngine[] = [];
  const candidates = [
    process.env.YZ_UNITY_HUB_ROOT,
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Unity', 'Hub', 'Editor'),
    '/Applications/Unity/Hub/Editor',
  ].filter(Boolean) as string[];
  for (const root of candidates) {
    roots.push(root);
    if (!fs.existsSync(root)) continue;
    for (const versionDir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!versionDir.isDirectory()) continue;
      const exe = process.platform === 'darwin'
        ? path.join(root, versionDir.name, 'Unity.app')
        : path.join(root, versionDir.name, 'Editor', process.platform === 'win32' ? 'Unity.exe' : 'Unity');
      if (fs.existsSync(exe)) {
        engines.push({ version: versionDir.name, path: exe, kind: 'external-unity' });
      }
    }
  }
  return { engines, roots };
}

function findUnrealInstalls(): { engines: DetectedEngine[]; roots: string[] } {
  const roots: string[] = [];
  const engines: DetectedEngine[] = [];
  const baseCandidates = [
    process.env.YZ_UNREAL_ROOT,
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Epic Games'),
  ].filter(Boolean) as string[];
  for (const base of baseCandidates) {
    roots.push(base);
    if (!fs.existsSync(base)) continue;
    for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
      if (!dir.isDirectory() || !/^UE_\d/.test(dir.name)) continue;
      const buildBat = path.join(base, dir.name, 'Engine', 'Build', 'BatchFiles', process.platform === 'win32' ? 'Build.bat' : 'Build.sh');
      if (fs.existsSync(buildBat)) {
        engines.push({ version: dir.name, path: buildBat, kind: 'external-unreal' });
      }
    }
  }
  return { engines, roots };
}

function findGodotEditors(): { engines: DetectedEngine[]; roots: string[] } {
  const roots: string[] = [];
  const engines: DetectedEngine[] = [];
  const candidates = [
    process.env.YZ_GODOT_PATH,
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Godot'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Godot') : '',
    '/Applications/Godot.app/Contents/MacOS/Godot',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const expanded = expandEnv(candidate);
    roots.push(expanded);
    if (!fs.existsSync(expanded)) continue;
    try {
      const stat = fs.statSync(expanded);
      if (stat.isFile()) {
        const match = path.basename(expanded).match(/Godot[_\s-]?v?(\d+(?:\.\d+)+)/i);
        engines.push({ version: match?.[1] || 'detected', path: expanded, kind: 'external-godot' });
        continue;
      }
      for (const entry of fs.readdirSync(expanded, { withFileTypes: true })) {
        if (!entry.isFile() || !/^Godot.*(?:\.exe)?$/i.test(entry.name)) continue;
        const exe = path.join(expanded, entry.name);
        const match = entry.name.match(/v?(\d+(?:\.\d+)+)/i);
        engines.push({ version: match?.[1] || 'detected', path: exe, kind: 'external-godot' });
      }
    } catch { /* 不可读目录跳过 */ }
  }
  return { engines, roots };
}

function findCocosCreators(): { engines: DetectedEngine[]; roots: string[] } {
  const roots: string[] = [];
  const engines: DetectedEngine[] = [];
  const candidates = [
    process.env.YZ_COCOS_CREATOR_PATH,
    'C:\\ProgramData\\cocos\\editors\\Creator',
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'CocosCreator'),
    '/Applications/CocosCreator.app/Contents/MacOS/CocosCreator',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const expanded = expandEnv(candidate);
    roots.push(expanded);
    if (!fs.existsSync(expanded)) continue;
    try {
      const stat = fs.statSync(expanded);
      if (stat.isFile()) {
        const match = path.basename(path.dirname(expanded)).match(/v?(\d+(?:\.\d+)+)/i);
        engines.push({ version: match?.[1] || 'detected', path: expanded, kind: 'external-cocos' });
        continue;
      }
      for (const versionDir of fs.readdirSync(expanded, { withFileTypes: true })) {
        if (!versionDir.isDirectory()) continue;
        const exe = path.join(
          expanded,
          versionDir.name,
          process.platform === 'darwin' ? 'CocosCreator.app' : (process.platform === 'win32' ? 'CocosCreator.exe' : 'CocosCreator'),
        );
        if (fs.existsSync(exe)) {
          engines.push({ version: versionDir.name, path: exe, kind: 'external-cocos' });
        }
      }
    } catch { /* 不可读目录跳过 */ }
  }
  return { engines, roots };
}

export function detectExternalEngines(): ExternalEngineDetection {
  const unity = findUnityEditors();
  const unreal = findUnrealInstalls();
  const cocos = findCocosCreators();
  const godot = findGodotEditors();
  return {
    unity: unity.engines,
    unreal: unreal.engines,
    cocos: cocos.engines,
    godot: godot.engines,
    checkedRoots: [...unity.roots, ...unreal.roots, ...cocos.roots, ...godot.roots],
  };
}
