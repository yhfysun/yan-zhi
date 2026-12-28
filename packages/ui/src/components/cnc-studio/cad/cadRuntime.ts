import opencascade from 'replicad-opencascadejs';
import opencascadeWasm from 'replicad-opencascadejs/wasm?url';
import manifoldModule from 'manifold-3d';
import manifoldWasm from 'manifold-3d/manifold.wasm?url';
import { setManifold, setOC } from 'replicad';

let ready: Promise<void> | null = null;

export function initCadRuntime(): Promise<void> {
  if (!ready) {
    const nodeRuntime = typeof process !== 'undefined'
      && Boolean(process.versions?.node);
    ready = Promise.all([
      opencascade(nodeRuntime ? undefined : { locateFile: () => opencascadeWasm }),
      manifoldModule(nodeRuntime ? undefined : { locateFile: () => manifoldWasm }),
    ]).then(([oc, manifold]) => {
      setOC(oc);
      setManifold(manifold);
    });
  }
  return ready;
}
