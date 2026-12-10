export type Drama3dFormat = 'vrm' | 'glb'

export interface Drama3dAssetRecord {
  id: string
  name: string
  format: Drama3dFormat
  size: number
  blob: Blob
  createdAt: number
}

export interface DramaTextureAssetRecord {
  id: string
  name: string
  mimeType: string
  size: number
  blob: Blob
  createdAt: number
}

const DB_NAME = 'yan-zhi-drama-3d'
const STORE_NAME = 'assets'
const TEXTURE_STORE_NAME = 'textures'
const DB_VERSION = 2
const MAX_ASSET_BYTES = 200 * 1024 * 1024
const MAX_TEXTURE_BYTES = 25 * 1024 * 1024

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('当前运行环境不支持本机 3D 资产库'))
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(TEXTURE_STORE_NAME)) {
        db.createObjectStore(TEXTURE_STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('3D 资产库打开失败'))
  })
}

function formatOf(name: string): Drama3dFormat | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.vrm')) return 'vrm'
  if (lower.endsWith('.glb')) return 'glb'
  return null
}

export async function importDrama3dFile(file: File): Promise<Drama3dAssetRecord> {
  const format = formatOf(file.name)
  if (!format) throw new Error('只支持 .vrm 或 .glb 模型文件')
  if (file.size <= 0) throw new Error('模型文件为空')
  if (file.size > MAX_ASSET_BYTES) throw new Error('模型文件超过 200MB，请先压缩或简化网格')

  const record: Drama3dAssetRecord = {
    id: `drama3d-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    format,
    size: file.size,
    blob: file,
    createdAt: Date.now(),
  }
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('模型保存失败'))
      transaction.onabort = () => reject(transaction.error || new Error('模型保存已取消'))
    })
    return record
  } finally {
    db.close()
  }
}

export async function loadDrama3dFile(id: string): Promise<Drama3dAssetRecord | null> {
  if (!id) return null
  const db = await openDatabase()
  try {
    return await new Promise<Drama3dAssetRecord | null>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).get(id)
      request.onsuccess = () => resolve((request.result as Drama3dAssetRecord | undefined) || null)
      request.onerror = () => reject(request.error || new Error('模型读取失败'))
    })
  } finally {
    db.close()
  }
}

export async function listDrama3dAssets(): Promise<Drama3dAssetRecord[]> {
  const db = await openDatabase()
  try {
    return await new Promise<Drama3dAssetRecord[]>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).getAll()
      request.onsuccess = () => resolve((request.result as Drama3dAssetRecord[]) || [])
      request.onerror = () => reject(request.error || new Error('3D 素材列表读取失败'))
    })
  } finally {
    db.close()
  }
}

export async function deleteDrama3dAsset(id: string): Promise<void> {
  if (!id) return
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('模型删除失败'))
    })
  } finally {
    db.close()
  }
}

export async function deleteDramaTextureAsset(id: string): Promise<void> {
  if (!id) return
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(TEXTURE_STORE_NAME, 'readwrite')
      transaction.objectStore(TEXTURE_STORE_NAME).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('贴图删除失败'))
    })
  } finally {
    db.close()
  }
}

/**
 * 直接把一段字节写进本机 3D 资产库（不经 File 对象）。
 *
 * 参数化内核（ygeo）产出的 GLB 是 Uint8Array，没有 File 包装；
 * 走 importDrama3dFile 会因为拿不到 name/size 而失败。
 */
export async function putDrama3dBlob(
  name: string,
  bytes: Uint8Array,
  format: Drama3dFormat = 'glb',
): Promise<Drama3dAssetRecord> {
  if (format !== 'glb' && format !== 'vrm') throw new Error('只支持 .vrm 或 .glb 模型文件');
  if (bytes.byteLength <= 0) throw new Error('模型文件为空');
  if (bytes.byteLength > MAX_ASSET_BYTES) throw new Error('模型文件超过 200MB，请先压缩或简化网格');
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'model/gltf-binary' });
  const record: Drama3dAssetRecord = {
    id: `drama3d-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.endsWith(`.${format}`) ? name : `${name}.${format}`,
    format,
    size: bytes.byteLength,
    blob,
    createdAt: Date.now(),
  };
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('模型保存失败'))
      transaction.onabort = () => reject(transaction.error || new Error('模型保存已取消'))
    })
    return record
  } finally {
    db.close()
  }
}

export async function importDramaTextureFile(file: File): Promise<DramaTextureAssetRecord> {
  const mimeType = String(file.type || '').toLowerCase()
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
    throw new Error('贴图只支持 PNG / JPG / WEBP')
  }
  if (file.size <= 0) throw new Error('贴图文件为空')
  if (file.size > MAX_TEXTURE_BYTES) throw new Error('贴图超过 25MB，请压缩后再导入')
  const record: DramaTextureAssetRecord = {
    id: `dramatex-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    mimeType,
    size: file.size,
    blob: file,
    createdAt: Date.now(),
  }
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(TEXTURE_STORE_NAME, 'readwrite')
      transaction.objectStore(TEXTURE_STORE_NAME).put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('贴图保存失败'))
      transaction.onabort = () => reject(transaction.error || new Error('贴图保存已取消'))
    })
    return record
  } finally {
    db.close()
  }
}

export async function loadDramaTextureFile(id: string): Promise<DramaTextureAssetRecord | null> {
  if (!id) return null
  const db = await openDatabase()
  try {
    return await new Promise<DramaTextureAssetRecord | null>((resolve, reject) => {
      const transaction = db.transaction(TEXTURE_STORE_NAME, 'readonly')
      const request = transaction.objectStore(TEXTURE_STORE_NAME).get(id)
      request.onsuccess = () => resolve((request.result as DramaTextureAssetRecord | undefined) || null)
      request.onerror = () => reject(request.error || new Error('贴图读取失败'))
    })
  } finally {
    db.close()
  }
}

export async function listDramaTextureAssets(): Promise<DramaTextureAssetRecord[]> {
  const db = await openDatabase()
  try {
    return await new Promise<DramaTextureAssetRecord[]>((resolve, reject) => {
      const transaction = db.transaction(TEXTURE_STORE_NAME, 'readonly')
      const request = transaction.objectStore(TEXTURE_STORE_NAME).getAll()
      request.onsuccess = () => resolve((request.result as DramaTextureAssetRecord[]) || [])
      request.onerror = () => reject(request.error || new Error('贴图素材列表读取失败'))
    })
  } finally {
    db.close()
  }
}
