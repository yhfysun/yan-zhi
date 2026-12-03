import { db } from '../db.js';
import { decrypt, encrypt } from '../utils/crypto.js';

const SECRET_FIELDS = [
  'appSecret',
  'verificationToken',
  'verification_token',
  'secret',
  'token',
  'encodingAesKey',
  'encodingAESKey',
  'clientSecret',
  'bridgeToken',
  'feishuUserTokenEnc',
] as const;

type ConnectorConfigRow = {
  provider?: string;
  config_json?: string | null;
  config_enc?: string | null;
};

function parseObject(raw: unknown): Record<string, any> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { ...(raw as Record<string, any>) };
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function hasValue(value: unknown): boolean {
  return typeof value === 'string' ? value.trim().length > 0 : value !== undefined && value !== null;
}

export function readImConnectorConfig(rowOrConfig: ConnectorConfigRow | Record<string, any>): Record<string, any> {
  const row = rowOrConfig as ConnectorConfigRow;
  if (typeof row.config_enc === 'string' && row.config_enc.trim()) {
    return parseObject(decrypt(row.config_enc));
  }
  return parseObject(row.config_json);
}

export function redactImConnectorConfig(rowOrConfig: ConnectorConfigRow | Record<string, any>): {
  config: Record<string, any>;
  secretConfigured: Record<string, boolean>;
} {
  const row = rowOrConfig as ConnectorConfigRow;
  const visible = parseObject(row.config_json);
  const full = readImConnectorConfig(row);
  const secretConfigured: Record<string, boolean> = {};
  for (const key of SECRET_FIELDS) {
    const configured = hasValue(full[key]);
    if (configured) secretConfigured[key] = true;
    delete visible[key];
  }
  return { config: visible, secretConfigured };
}

export function prepareImConnectorConfig(
  provider: string,
  input: Record<string, unknown>,
  existingRow?: ConnectorConfigRow | null,
): { safeConfigJson: string; configEnc: string; fullConfig: Record<string, any> } {
  const existing = existingRow ? readImConnectorConfig(existingRow) : {};
  const incoming = parseObject(input);
  const full: Record<string, any> = { ...existing, ...incoming, provider };

  for (const key of SECRET_FIELDS) {
    if (input[key] === null) {
      delete full[key];
      continue;
    }
    if (input[key] === undefined || !hasValue(input[key])) {
      if (hasValue(existing[key])) full[key] = existing[key];
      else delete full[key];
    }
  }
  delete full.provider;

  const safe = { ...full };
  for (const key of SECRET_FIELDS) delete safe[key];

  return {
    safeConfigJson: JSON.stringify(safe),
    configEnc: encrypt(JSON.stringify(full)),
    fullConfig: full,
  };
}

export function migrateImConnectorSecrets(): number {
  const rows = db.prepare(
    'SELECT id, provider, config_json, config_enc FROM im_connector WHERE config_enc IS NULL OR config_enc = \'\'',
  ).all() as any[];
  let migrated = 0;
  const update = db.prepare(
    'UPDATE im_connector SET config_json = ?, config_enc = ?, updated_at = ? WHERE id = ?',
  );
  for (const row of rows) {
    const source = parseObject(row.config_json);
    const prepared = prepareImConnectorConfig(row.provider || '', source);
    update.run(prepared.safeConfigJson, prepared.configEnc, Date.now(), row.id);
    migrated += 1;
  }
  return migrated;
}
