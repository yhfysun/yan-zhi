import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CURATED_APP_ADAPTER_CATALOG,
  type CuratedAppAdapterCatalogEntry,
} from './catalog.js';

export type DesktopAppId = 'inkscape' | 'blender';
export type InkscapeExportFormat = 'png' | 'pdf' | 'eps' | 'ps' | 'svg';
export type BlenderRenderEngine = 'auto' | 'eevee' | 'workbench' | 'cycles';

export interface DesktopAppInfo {
  id: DesktopAppId;
  label: string;
  executable: string;
  source: 'env' | 'known-location' | 'path';
  version: string;
}

export interface ExecOptions {
  timeout?: number;
  maxBuffer?: number;
  env?: Record<string, string>;
  signal?: AbortSignal;
}

export interface ExecOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string;
}

export type AdapterExec = (file: string, args: string[], options?: ExecOptions) => Promise<ExecOutcome>;

export interface DesktopAppAdapterServiceOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exec?: AdapterExec;
  fileExists?: (filePath: string) => boolean;
  readDirectoryNames?: (directory: string) => string[];
  now?: () => number;
}

export interface InkscapeExportOptions {
  format: InkscapeExportFormat;
  overwrite?: boolean;
  area?: 'page' | 'drawing';
  dpi?: number;
  width?: number;
  height?: number;
  backgroundOpacity?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface BlenderRenderOptions {
  overwrite?: boolean;
  engine?: BlenderRenderEngine;
  width?: number;
  height?: number;
  samples?: number;
  frame?: number;
  camera?: string;
  transparent?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface BlenderExportGlbOptions {
  overwrite?: boolean;
  selectionOnly?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const APP_LABELS: Record<DesktopAppId, string> = {
  inkscape: 'Inkscape',
  blender: 'Blender',
};

const INKSCAPE_EXPORT_FORMATS = new Set<InkscapeExportFormat>(['png', 'pdf', 'eps', 'ps', 'svg']);
const BLENDER_ENGINES = new Set<BlenderRenderEngine>(['auto', 'eevee', 'workbench', 'cycles']);
const MAX_INKSCAPE_INPUT_BYTES = 64 * 1024 * 1024;
const MAX_BLENDER_INPUT_BYTES = 1024 * 1024 * 1024;
const BLENDER_RESULT_MARKER = '__YZ_BLENDER_RESULT__';

function clampInteger(value: unknown, min: number, max: number, label: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} 必须是 ${min} 到 ${max} 之间的整数`);
  }
  return parsed;
}

function clampNumber(value: unknown, min: number, max: number, label: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} 必须是 ${min} 到 ${max} 之间的数字`);
  }
  return parsed;
}

function parseVersion(id: DesktopAppId, output: string): string {
  const pattern = id === 'inkscape'
    ? /\bInkscape\s+([0-9]+(?:\.[0-9]+){1,3})/i
    : /\bBlender\s+([0-9]+(?:\.[0-9]+){1,3})/i;
  return pattern.exec(output)?.[1] || '';
}

function defaultExec(file: string, args: string[], options: ExecOptions = {}): Promise<ExecOutcome> {
  return new Promise((resolve) => {
    execFile(file, args, {
      timeout: options.timeout ?? 60_000,
      maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
      env: options.env ? { ...process.env, ...options.env } : process.env,
      signal: options.signal,
    }, (error, stdout, stderr) => {
      const nodeError = error as NodeJS.ErrnoException | null;
      const numericCode = typeof (nodeError as { code?: unknown } | null)?.code === 'number'
        ? Number((nodeError as { code?: number }).code)
        : null;
      resolve({
        exitCode: error ? (numericCode ?? (nodeError?.name === 'AbortError' ? 130 : 1)) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        ...(error ? { error: nodeError?.message || String(error) } : {}),
      });
    });
  });
}

function uniqueExistingFiles(candidates: Array<{ file: string; source: DesktopAppInfo['source'] }>, exists: (file: string) => boolean) {
  const seen = new Set<string>();
  const result: Array<{ file: string; source: DesktopAppInfo['source'] }> = [];
  for (const candidate of candidates) {
    const file = String(candidate.file || '').trim();
    if (!file) continue;
    const key = process.platform === 'win32' ? file.toLowerCase() : file;
    if (seen.has(key)) continue;
    seen.add(key);
    if (exists(file)) result.push({ file, source: candidate.source });
  }
  return result;
}

export function parseInkscapeQueryAll(stdout: string): {
  objects: Array<{ id: string; x: number; y: number; width: number; height: number }>;
} {
  const objects: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(',');
    if (parts.length < 5) continue;
    const numbers = parts.slice(-4).map(Number);
    if (numbers.some((value) => !Number.isFinite(value))) continue;
    objects.push({
      id: parts.slice(0, -4).join(','),
      x: numbers[0],
      y: numbers[1],
      width: numbers[2],
      height: numbers[3],
    });
  }
  return { objects };
}

export function buildInkscapeInspectArgv(inputPath: string): string[] {
  return ['--query-all', inputPath];
}

export function buildInkscapeExportArgv(
  inputPath: string,
  outputPath: string,
  options: Omit<InkscapeExportOptions, 'overwrite' | 'timeoutMs' | 'signal'>,
): string[] {
  const format = String(options.format || '').toLowerCase() as InkscapeExportFormat;
  if (!INKSCAPE_EXPORT_FORMATS.has(format)) {
    throw new Error('format 仅支持 png / pdf / eps / ps / svg');
  }
  const args = [
    `--export-type=${format}`,
    `--export-filename=${outputPath}`,
  ];
  if (format === 'png') {
    args.push(options.area === 'drawing' ? '--export-area-drawing' : '--export-area-page');
    const dpi = clampNumber(options.dpi, 12, 2400, 'dpi');
    const width = clampInteger(options.width, 1, 32768, 'width');
    const height = clampInteger(options.height, 1, 32768, 'height');
    const opacity = clampNumber(options.backgroundOpacity, 0, 1, 'backgroundOpacity');
    if (dpi !== undefined) args.push(`--export-dpi=${dpi}`);
    if (width !== undefined) args.push(`--export-width=${width}`);
    if (height !== undefined) args.push(`--export-height=${height}`);
    if (opacity !== undefined) args.push(`--export-background-opacity=${opacity}`);
  }
  args.push(inputPath);
  return args;
}

const BLENDER_SCRIPT = String.raw`
import base64
import bpy
import json
import os
import sys

MARKER = "__YZ_BLENDER_RESULT__"

def emit(payload):
    print(MARKER + json.dumps(payload, ensure_ascii=False))

def read_spec():
    raw = os.environ.get("YZ_BLENDER_SPEC", "e30=")
    return json.loads(base64.b64decode(raw).decode("utf-8"))

def inspect_scene():
    scene = bpy.context.scene
    objects = []
    for obj in bpy.data.objects:
        item = {
            "name": obj.name,
            "type": obj.type,
            "hideRender": bool(obj.hide_render),
            "hideViewport": bool(obj.hide_viewport),
        }
        if obj.type == "MESH" and obj.data is not None:
            item.update({
                "vertices": len(obj.data.vertices),
                "polygons": len(obj.data.polygons),
                "materials": [slot.material.name for slot in obj.material_slots if slot.material is not None],
                "modifiers": [modifier.name for modifier in obj.modifiers],
            })
        objects.append(item)
    return {
        "ok": True,
        "operation": "inspect",
        "blenderVersion": bpy.app.version_string,
        "file": bpy.data.filepath,
        "scene": {
            "name": scene.name,
            "renderEngine": scene.render.engine,
            "frameStart": scene.frame_start,
            "frameEnd": scene.frame_end,
            "frameCurrent": scene.frame_current,
            "resolution": [scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage],
            "camera": scene.camera.name if scene.camera is not None else "",
        },
        "objects": objects,
        "counts": {
            "objects": len(bpy.data.objects),
            "meshes": len(bpy.data.meshes),
            "materials": len(bpy.data.materials),
            "cameras": len(bpy.data.cameras),
            "lights": len(bpy.data.lights),
            "images": len(bpy.data.images),
            "collections": len(bpy.data.collections),
        },
        "externalFiles": list(bpy.utils.blend_paths(absolute=False, packed=False)),
    }

def render_still(spec):
    scene = bpy.context.scene
    requested = str(spec.get("engine") or "auto").lower()
    if requested == "eevee":
        applied = False
        for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
            try:
                scene.render.engine = candidate
                applied = True
                break
            except Exception:
                pass
        if not applied:
            raise RuntimeError("当前 Blender 版本不支持 EEVEE 无头渲染引擎")
    elif requested == "workbench":
        scene.render.engine = "BLENDER_WORKBENCH"
    elif requested == "cycles":
        scene.render.engine = "CYCLES"
    elif requested != "auto":
        raise RuntimeError("不支持的 Blender 渲染引擎：" + requested)

    width = int(spec.get("width") or scene.render.resolution_x)
    height = int(spec.get("height") or scene.render.resolution_y)
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100

    samples = spec.get("samples")
    if samples is not None:
        samples = int(samples)
        if scene.render.engine == "CYCLES" and hasattr(scene, "cycles"):
            scene.cycles.samples = samples
        elif hasattr(scene, "eevee"):
            scene.eevee.taa_render_samples = samples

    frame = spec.get("frame")
    if frame is not None:
        scene.frame_set(int(frame))

    camera_name = str(spec.get("camera") or "").strip()
    if camera_name:
        camera = bpy.data.objects.get(camera_name)
        if camera is None or camera.type != "CAMERA":
            raise RuntimeError("找不到相机对象：" + camera_name)
        scene.camera = camera

    scene.render.film_transparent = bool(spec.get("transparent", False))
    scene.render.image_settings.file_format = "PNG"
    output_path = str(spec.get("output") or "")
    if not output_path:
        raise RuntimeError("render 缺少 output")
    scene.render.filepath = output_path
    result = bpy.ops.render.render(write_still=True)
    if "FINISHED" not in result:
        raise RuntimeError("Blender render 返回 " + str(sorted(result)))
    return {
        "ok": True,
        "operation": "render",
        "output": output_path,
        "engine": scene.render.engine,
        "width": width,
        "height": height,
        "frame": scene.frame_current,
        "camera": scene.camera.name if scene.camera is not None else "",
    }

def export_glb(spec):
    output_path = str(spec.get("output") or "")
    if not output_path:
        raise RuntimeError("export_glb 缺少 output")
    exporter = getattr(getattr(bpy.ops, "export_scene", None), "gltf", None)
    if exporter is None:
        raise RuntimeError("当前 Blender 未提供 glTF/GLB 导出器")
    result = exporter(
        filepath=output_path,
        export_format="GLB",
        use_selection=bool(spec.get("selectionOnly", False)),
        export_apply=True,
    )
    if "FINISHED" not in result:
        raise RuntimeError("Blender GLB 导出返回 " + str(sorted(result)))
    return {"ok": True, "operation": "export_glb", "output": output_path}

try:
    spec = read_spec()
    operation = os.environ.get("YZ_BLENDER_OP", "inspect")
    if operation == "inspect":
        emit(inspect_scene())
    elif operation == "render":
        emit(render_still(spec))
    elif operation == "export_glb":
        emit(export_glb(spec))
    else:
        raise RuntimeError("未知 Blender 操作：" + operation)
except Exception as exc:
    emit({"ok": False, "error": str(exc), "errorType": type(exc).__name__})
    sys.exit(1)
`.trim();

export function buildBlenderArgv(inputPath: string): string[] {
  return ['--background', '--disable-autoexec', inputPath, '--python-expr', BLENDER_SCRIPT];
}

export function parseBlenderResult(stdout: string): Record<string, any> | null {
  const lines = String(stdout || '').split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index];
    const markerIndex = line.indexOf(BLENDER_RESULT_MARKER);
    if (markerIndex < 0) continue;
    try {
      const parsed = JSON.parse(line.slice(markerIndex + BLENDER_RESULT_MARKER.length));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function appInstallHint(id: DesktopAppId): string {
  return id === 'inkscape'
    ? '请安装 Inkscape，或通过 YZ_INKSCAPE_PATH 指定 inkscape 可执行文件。'
    : '请安装 Blender，或通过 YZ_BLENDER_PATH 指定 blender 可执行文件。';
}

function outputSuffix(format: InkscapeExportFormat): string {
  return format;
}

export class DesktopAppAdapterService {
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly exec: AdapterExec;
  private readonly fileExists: (filePath: string) => boolean;
  private readonly readDirectoryNames: (directory: string) => string[];
  private readonly now: () => number;
  private readonly cache = new Map<DesktopAppId, DesktopAppInfo>();

  constructor(options: DesktopAppAdapterServiceOptions = {}) {
    this.platform = options.platform || process.platform;
    this.env = options.env || process.env;
    this.exec = options.exec || defaultExec;
    this.fileExists = options.fileExists || ((filePath) => {
      try {
        return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
      } catch {
        return false;
      }
    });
    this.readDirectoryNames = options.readDirectoryNames || ((directory) => {
      try {
        return fs.readdirSync(directory, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name);
      } catch {
        return [];
      }
    });
    this.now = options.now || Date.now;
  }

  private knownCandidates(id: DesktopAppId): Array<{ file: string; source: DesktopAppInfo['source'] }> {
    const envName = id === 'inkscape' ? 'YZ_INKSCAPE_PATH' : 'YZ_BLENDER_PATH';
    const explicit = String(this.env[envName] || '').trim();
    const home = this.env.USERPROFILE || this.env.HOME || os.homedir();
    const programFiles = this.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = this.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = this.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const candidates: Array<{ file: string; source: DesktopAppInfo['source'] }> = [];
    if (explicit) candidates.push({ file: explicit, source: 'env' });

    if (id === 'inkscape') {
      if (this.platform === 'win32') {
        candidates.push(
          { file: path.join(programFiles, 'Inkscape', 'bin', 'inkscape.exe'), source: 'known-location' },
          { file: path.join(programFiles, 'Inkscape', 'bin', 'inkscape.com'), source: 'known-location' },
          { file: path.join(programFilesX86, 'Inkscape', 'bin', 'inkscape.exe'), source: 'known-location' },
          { file: path.join(localAppData, 'Programs', 'Inkscape', 'bin', 'inkscape.exe'), source: 'known-location' },
        );
      } else if (this.platform === 'darwin') {
        candidates.push(
          { file: '/Applications/Inkscape.app/Contents/MacOS/inkscape', source: 'known-location' },
          { file: path.join(home, 'Applications', 'Inkscape.app', 'Contents', 'MacOS', 'inkscape'), source: 'known-location' },
        );
      } else {
        candidates.push(
          { file: '/usr/bin/inkscape', source: 'known-location' },
          { file: '/usr/local/bin/inkscape', source: 'known-location' },
          { file: '/snap/bin/inkscape', source: 'known-location' },
        );
      }
    } else {
      if (this.platform === 'win32') {
        for (const root of [path.join(programFiles, 'Blender Foundation'), path.join(programFilesX86, 'Blender Foundation')]) {
          const directories = this.readDirectoryNames(root)
            .filter((name) => /^Blender\b/i.test(name))
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
          for (const directory of directories) {
            candidates.push({ file: path.join(root, directory, 'blender.exe'), source: 'known-location' });
          }
        }
        const steam = path.join(programFilesX86, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe');
        candidates.push({ file: steam, source: 'known-location' });
      } else if (this.platform === 'darwin') {
        candidates.push({ file: '/Applications/Blender.app/Contents/MacOS/Blender', source: 'known-location' });
      } else {
        candidates.push(
          { file: '/usr/bin/blender', source: 'known-location' },
          { file: '/usr/local/bin/blender', source: 'known-location' },
          { file: '/snap/bin/blender', source: 'known-location' },
        );
      }
    }

    const command = id === 'inkscape'
      ? (this.platform === 'win32' ? ['inkscape.exe', 'inkscape'] : ['inkscape'])
      : (this.platform === 'win32' ? ['blender.exe', 'blender'] : ['blender']);
    for (const entry of command) candidates.push({ file: entry, source: 'path' });
    return candidates;
  }

  private async probe(candidate: { file: string; source: DesktopAppInfo['source'] }, id: DesktopAppId): Promise<DesktopAppInfo | null> {
    const outcome = await this.exec(candidate.file, ['--version'], {
      timeout: 10_000,
      maxBuffer: 512 * 1024,
    });
    const text = `${outcome.stdout}\n${outcome.stderr}`;
    const version = parseVersion(id, text);
    if (outcome.exitCode !== 0 && !version) return null;
    if (!version && !new RegExp(APP_LABELS[id], 'i').test(text)) return null;
    return {
      id,
      label: APP_LABELS[id],
      executable: candidate.file,
      source: candidate.source,
      version: version || 'unknown',
    };
  }

  async detect(id: DesktopAppId, force = false): Promise<DesktopAppInfo | null> {
    if (!force && this.cache.has(id)) return this.cache.get(id) || null;
    const candidates = this.knownCandidates(id);
    const explicit = candidates.filter((candidate) => candidate.source === 'env');
    const knownExisting = uniqueExistingFiles(
      candidates.filter((candidate) => candidate.source === 'known-location'),
      this.fileExists,
    );
    const pathCommands = candidates.filter((candidate) => candidate.source === 'path');
    for (const candidate of [...explicit, ...knownExisting, ...pathCommands]) {
      const found = await this.probe(candidate, id);
      if (found) {
        this.cache.set(id, found);
        return found;
      }
    }
    return null;
  }

  async status(force = false): Promise<{
    localOnly: true;
    catalog: readonly CuratedAppAdapterCatalogEntry[];
    adapters: Array<{
      id: DesktopAppId;
      label: string;
      installed: boolean;
      executable?: string;
      source?: DesktopAppInfo['source'];
      version?: string;
      installHint?: string;
    }>;
  }> {
    const adapters = [];
    for (const id of ['inkscape', 'blender'] as const) {
      const found = await this.detect(id, force);
      adapters.push(found
        ? {
            id,
            label: found.label,
            installed: true,
            executable: found.executable,
            source: found.source,
            version: found.version,
          }
        : {
            id,
            label: APP_LABELS[id],
            installed: false,
            installHint: appInstallHint(id),
          });
    }
    return { localOnly: true, catalog: CURATED_APP_ADAPTER_CATALOG, adapters };
  }

  private async requireApp(id: DesktopAppId): Promise<DesktopAppInfo> {
    const found = await this.detect(id, false);
    if (!found) throw new Error(`${APP_LABELS[id]} 未安装或不可执行。${appInstallHint(id)}`);
    return found;
  }

  private validateLocalInput(inputPath: string, extensions: string[], maxBytes: number, label: string): string {
    const resolved = path.resolve(String(inputPath || ''));
    if (!inputPath || !path.isAbsolute(resolved)) throw new Error(`${label}必须使用绝对路径`);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      throw new Error(`${label}不存在：${resolved}`);
    }
    if (!stat.isFile()) throw new Error(`${label}不是文件：${resolved}`);
    if (stat.size > maxBytes) throw new Error(`${label}超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
    if (!extensions.includes(path.extname(resolved).toLowerCase())) {
      throw new Error(`${label}仅支持 ${extensions.join(' / ')} 文件`);
    }
    return resolved;
  }

  private async prepareOutput(
    inputPath: string,
    outputPath: string,
    expectedExtension: string,
    overwrite: boolean,
  ): Promise<{ outputPath: string; stagingPath: string }> {
    const output = path.resolve(String(outputPath || ''));
    if (!outputPath || !path.isAbsolute(output)) throw new Error('输出文件必须使用绝对路径');
    if (output.toLowerCase() === inputPath.toLowerCase()) throw new Error('输出路径不能覆盖输入文件');
    if (path.extname(output).toLowerCase() !== `.${expectedExtension}`) {
      throw new Error(`输出文件扩展名必须是 .${expectedExtension}`);
    }
    if (!overwrite && fs.existsSync(output)) throw new Error(`输出文件已存在：${output}`);
    await fsp.mkdir(path.dirname(output), { recursive: true });
    const staging = path.join(
      path.dirname(output),
      `.${path.basename(output)}.yz-${process.pid}-${this.now()}.tmp.${expectedExtension}`,
    );
    await fsp.rm(staging, { force: true }).catch(() => undefined);
    return { outputPath: output, stagingPath: staging };
  }

  private async finalizeOutput(stagingPath: string, outputPath: string, overwrite: boolean): Promise<number> {
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(stagingPath);
    } catch {
      throw new Error('软件命令已结束，但没有生成输出文件');
    }
    if (!stat.isFile() || stat.size <= 0) throw new Error('软件命令生成了空输出文件');
    if (overwrite) await fsp.rm(outputPath, { force: true }).catch(() => undefined);
    await fsp.rename(stagingPath, outputPath);
    return stat.size;
  }

  async inspectInkscape(inputPath: string, signal?: AbortSignal): Promise<{
    app: DesktopAppInfo;
    inputPath: string;
    objects: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  }> {
    const app = await this.requireApp('inkscape');
    const input = this.validateLocalInput(inputPath, ['.svg', '.svgz'], MAX_INKSCAPE_INPUT_BYTES, 'SVG 输入文件');
    const result = await this.exec(app.executable, buildInkscapeInspectArgv(input), {
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
      signal,
    });
    if (result.exitCode !== 0) {
      const detail = (result.stderr || result.stdout || result.error || '').trim().slice(0, 1600);
      throw new Error(`Inkscape 查询失败：${detail || `退出码 ${result.exitCode}`}`);
    }
    return { app, inputPath: input, ...parseInkscapeQueryAll(result.stdout) };
  }

  async exportInkscape(
    inputPath: string,
    outputPath: string,
    options: InkscapeExportOptions,
  ): Promise<{ app: DesktopAppInfo; inputPath: string; outputPath: string; format: InkscapeExportFormat; bytes: number }> {
    const app = await this.requireApp('inkscape');
    const input = this.validateLocalInput(inputPath, ['.svg', '.svgz'], MAX_INKSCAPE_INPUT_BYTES, 'SVG 输入文件');
    const format = String(options.format || '').toLowerCase() as InkscapeExportFormat;
    if (!INKSCAPE_EXPORT_FORMATS.has(format)) throw new Error('format 仅支持 png / pdf / eps / ps / svg');
    const prepared = await this.prepareOutput(input, outputPath, outputSuffix(format), options.overwrite === true);
    const args = buildInkscapeExportArgv(input, prepared.stagingPath, {
      format,
      area: options.area,
      dpi: options.dpi,
      width: options.width,
      height: options.height,
      backgroundOpacity: options.backgroundOpacity,
    });
    try {
      const result = await this.exec(app.executable, args, {
        timeout: options.timeoutMs ?? 300_000,
        maxBuffer: 8 * 1024 * 1024,
        signal: options.signal,
      });
      if (result.exitCode !== 0) {
        const detail = (result.stderr || result.stdout || result.error || '').trim().slice(0, 1600);
        throw new Error(`Inkscape 导出失败：${detail || `退出码 ${result.exitCode}`}`);
      }
      const bytes = await this.finalizeOutput(prepared.stagingPath, prepared.outputPath, options.overwrite === true);
      return { app, inputPath: input, outputPath: prepared.outputPath, format, bytes };
    } catch (error) {
      await fsp.rm(prepared.stagingPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private blenderEnvironment(operation: 'inspect' | 'render' | 'export_glb', spec: Record<string, unknown>): Record<string, string> {
    return {
      YZ_BLENDER_OP: operation,
      YZ_BLENDER_SPEC: Buffer.from(JSON.stringify(spec), 'utf8').toString('base64'),
    };
  }

  private async runBlender(
    app: DesktopAppInfo,
    input: string,
    operation: 'inspect' | 'render' | 'export_glb',
    spec: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Record<string, any>> {
    const result = await this.exec(app.executable, buildBlenderArgv(input), {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env: this.blenderEnvironment(operation, spec),
      signal,
    });
    const parsed = parseBlenderResult(result.stdout);
    if (result.exitCode !== 0 || !parsed || parsed.ok === false) {
      const reason = parsed?.error
        || (result.stderr || result.stdout || result.error || '').trim().slice(-1800)
        || `退出码 ${result.exitCode}`;
      throw new Error(`Blender ${operation} 失败：${reason}`);
    }
    return parsed;
  }

  async inspectBlender(inputPath: string, signal?: AbortSignal): Promise<{
    app: DesktopAppInfo;
    inputPath: string;
    result: Record<string, any>;
  }> {
    const app = await this.requireApp('blender');
    const input = this.validateLocalInput(inputPath, ['.blend'], MAX_BLENDER_INPUT_BYTES, 'Blender 工程文件');
    const result = await this.runBlender(app, input, 'inspect', {}, 120_000, signal);
    return { app, inputPath: input, result };
  }

  async renderBlender(
    inputPath: string,
    outputPath: string,
    options: BlenderRenderOptions,
  ): Promise<{ app: DesktopAppInfo; inputPath: string; outputPath: string; bytes: number; result: Record<string, any> }> {
    const app = await this.requireApp('blender');
    const input = this.validateLocalInput(inputPath, ['.blend'], MAX_BLENDER_INPUT_BYTES, 'Blender 工程文件');
    const engine = String(options.engine || 'auto').toLowerCase() as BlenderRenderEngine;
    if (!BLENDER_ENGINES.has(engine)) throw new Error('engine 仅支持 auto / eevee / workbench / cycles');
    const width = clampInteger(options.width, 16, 16384, 'width');
    const height = clampInteger(options.height, 16, 16384, 'height');
    const samples = clampInteger(options.samples, 1, 4096, 'samples');
    const frame = clampInteger(options.frame, -100000, 100000, 'frame');
    const camera = options.camera ? String(options.camera).trim() : '';
    if (camera.length > 128 || /[\u0000-\u001f\u007f]/.test(camera)) throw new Error('camera 名称非法或过长');
    const prepared = await this.prepareOutput(input, outputPath, 'png', options.overwrite === true);
    try {
      const result = await this.runBlender(app, input, 'render', {
        output: prepared.stagingPath,
        engine,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
        ...(samples === undefined ? {} : { samples }),
        ...(frame === undefined ? {} : { frame }),
        ...(camera ? { camera } : {}),
        transparent: options.transparent === true,
      }, options.timeoutMs ?? 1_800_000, options.signal);
      const bytes = await this.finalizeOutput(prepared.stagingPath, prepared.outputPath, options.overwrite === true);
      return { app, inputPath: input, outputPath: prepared.outputPath, bytes, result };
    } catch (error) {
      await fsp.rm(prepared.stagingPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async exportBlenderGlb(
    inputPath: string,
    outputPath: string,
    options: BlenderExportGlbOptions,
  ): Promise<{ app: DesktopAppInfo; inputPath: string; outputPath: string; bytes: number; result: Record<string, any> }> {
    const app = await this.requireApp('blender');
    const input = this.validateLocalInput(inputPath, ['.blend'], MAX_BLENDER_INPUT_BYTES, 'Blender 工程文件');
    const prepared = await this.prepareOutput(input, outputPath, 'glb', options.overwrite === true);
    try {
      const result = await this.runBlender(app, input, 'export_glb', {
        output: prepared.stagingPath,
        selectionOnly: options.selectionOnly === true,
      }, options.timeoutMs ?? 600_000, options.signal);
      const bytes = await this.finalizeOutput(prepared.stagingPath, prepared.outputPath, options.overwrite === true);
      return { app, inputPath: input, outputPath: prepared.outputPath, bytes, result };
    } catch (error) {
      await fsp.rm(prepared.stagingPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}

export const desktopAppAdapterService = new DesktopAppAdapterService();
