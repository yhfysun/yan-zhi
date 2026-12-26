export interface CuratedAppAdapterCatalogEntry {
  id: 'threemf' | 'inkscape' | 'blender';
  label: string;
  integration: string;
  backend: 'internal-typescript' | 'external-software';
  requiresSoftware: boolean;
  autoInstall: false;
  operations: string[];
  source: {
    project: string;
    commit: string;
    license: string;
  };
}

/**
 * Local, curated discovery metadata. This is intentionally not fetched from
 * CLI-Hub at runtime: upstream registry entries and install commands are not
 * treated as trusted code execution input.
 */
export const CURATED_APP_ADAPTER_CATALOG: readonly CuratedAppAdapterCatalogEntry[] = [
  {
    id: 'threemf',
    label: '3MF 网格检查与修复',
    integration: 'cnc-studio',
    backend: 'internal-typescript',
    requiresSoftware: false,
    autoInstall: false,
    operations: ['inspect', 'repair', 'resize-holes'],
    source: {
      project: 'HKUDS/CLI-Anything',
      commit: '34f5195',
      license: 'Apache-2.0',
    },
  },
  {
    id: 'inkscape',
    label: 'Inkscape',
    integration: 'desktop-app-adapters',
    backend: 'external-software',
    requiresSoftware: true,
    autoInstall: false,
    operations: ['inspect-svg', 'export-png', 'export-pdf', 'export-svg'],
    source: {
      project: 'HKUDS/CLI-Anything harness methodology',
      commit: '34f5195',
      license: 'Apache-2.0',
    },
  },
  {
    id: 'blender',
    label: 'Blender',
    integration: 'desktop-app-adapters',
    backend: 'external-software',
    requiresSoftware: true,
    autoInstall: false,
    operations: ['inspect-blend', 'render-still', 'export-glb'],
    source: {
      project: 'HKUDS/CLI-Anything harness methodology',
      commit: '34f5195',
      license: 'Apache-2.0',
    },
  },
];
