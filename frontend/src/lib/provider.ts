import { decodeVaultDatumJson, deriveVaultStatus } from "./plutus";
import type { NetworkTip, ProviderConfig, VaultRecord } from "./types";

const BLOCKFROST_PREPROD_BASE = "https://cardano-preprod.blockfrost.io/api/v0";
const KOIOS_PREPROD_BASE = "https://preprod.koios.rest/api/v1";

export const PROVIDER_STORAGE_KEY = "cardano_rwa_vault_provider_config_v1";

export const DEFAULT_PREPROD_VAULT_SCRIPT_ADDRESS =
  "addr_test1wzrucq9c29y6zjqrfds779p98xqxw08y5gc37ffx4awxwxqt425fm";
export const DEFAULT_PREPROD_SHARE_POLICY_ID =
  "0eb46efd4d4d38f007c22ba0569ae8d05f4f8cb4b989c0f577b30979";
export const DEFAULT_PREPROD_SETTINGS_ADDRESS =
  "addr_test1wqr04mu6dv5cnhnem4732nqgcujk290wxsnu5jw59x8tras7gk98d";
export const DEFAULT_PREPROD_SETTINGS_POLICY_ID =
  "06faef9a6b2989de79dd7d154c08c7256515ee3427ca49d4298eb1f6";

export const PREPROD_VERIFIED_TXS = {
  settingsLaunch: "acb515502fe5972e63c62bd704b1e3faf38f8f1e13fbefac391d74fa7865e421",
  mintAndCreateVault: "301a851c74f33c7c688e06e8aad084957460f2aa622f3d14c171c71fb3fe2f70",
  releaseMilestone1: "791c18404c9ea8cb651a5dee89b11606e6f2b4c2dd6dd324be7f6387103eb939",
} as const;

export interface PreprodSettingsStatus {
  source: "live" | "fallback";
  paused: boolean;
  utxoRef: string;
  settingsAddress: string;
  settingsPolicyId: string;
  fetchedAt: number;
  error?: string;
}

export function getEnvDefaultProviderConfig(): ProviderConfig {
  const rawProvider = (process.env.NEXT_PUBLIC_PROVIDER ?? "koios").toLowerCase();
  const provider = rawProvider === "blockfrost" ? "blockfrost" : "koios";

  return {
    provider,
    blockfrostKey: process.env.NEXT_PUBLIC_BLOCKFROST_KEY ?? "",
    koiosToken: process.env.NEXT_PUBLIC_KOIOS_TOKEN ?? "",
    network: "preprod",
    vaultScriptAddress:
      process.env.NEXT_PUBLIC_VAULT_SCRIPT_ADDRESS || DEFAULT_PREPROD_VAULT_SCRIPT_ADDRESS,
    sharePolicyId:
      process.env.NEXT_PUBLIC_SHARE_POLICY_ID || DEFAULT_PREPROD_SHARE_POLICY_ID,
  };
}

export function loadStoredProviderConfig(): ProviderConfig {
  const fallback = getEnvDefaultProviderConfig();
  if (typeof window === "undefined") return fallback;

  try {
    const raw = window.localStorage.getItem(PROVIDER_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ProviderConfig>;
    return {
      provider: parsed.provider === "blockfrost" ? "blockfrost" : parsed.provider === "koios" ? "koios" : fallback.provider,
      blockfrostKey: typeof parsed.blockfrostKey === "string" ? parsed.blockfrostKey : fallback.blockfrostKey,
      koiosToken: typeof parsed.koiosToken === "string" ? parsed.koiosToken : fallback.koiosToken,
      network: "preprod",
      vaultScriptAddress:
        typeof parsed.vaultScriptAddress === "string" ? parsed.vaultScriptAddress : fallback.vaultScriptAddress,
      sharePolicyId: typeof parsed.sharePolicyId === "string" ? parsed.sharePolicyId : fallback.sharePolicyId,
    };
  } catch {
    return fallback;
  }
}

export function saveProviderConfig(config: ProviderConfig): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(PROVIDER_STORAGE_KEY, JSON.stringify(config));
}

export function clearStoredProviderConfig(): ProviderConfig {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(PROVIDER_STORAGE_KEY);
  }
  return getEnvDefaultProviderConfig();
}

function buildKoiosHeaders(token: string): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

export async function fetchPreprodTip(config: ProviderConfig): Promise<NetworkTip> {
  if (config.provider === "blockfrost") {
    if (!config.blockfrostKey.trim()) {
      throw new Error("Blockfrost API key no configurada para Preprod.");
    }
    const res = await fetch(`${BLOCKFROST_PREPROD_BASE}/blocks/latest`, {
      headers: { project_id: config.blockfrostKey.trim() },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Blockfrost Preprod error (${res.status})`);
    }
    const data = (await res.json()) as {
      height?: number;
      slot?: number;
      epoch?: number;
      hash?: string;
    };
    return {
      blockNo: data.height ?? 0,
      slotNo: data.slot ?? 0,
      epochNo: data.epoch ?? 0,
      blockHash: data.hash ?? "",
      fetchedAt: Date.now(),
    };
  }

  const res = await fetch(`${KOIOS_PREPROD_BASE}/tip`, {
    headers: buildKoiosHeaders(config.koiosToken),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Koios Preprod error (${res.status})`);
  }
  const rows = (await res.json()) as Array<{
    block_no?: number;
    abs_slot?: number;
    epoch_no?: number;
    hash?: string;
  }>;
  const tip = rows[0];
  if (!tip) {
    throw new Error("Respuesta vacía desde Koios Preprod /tip.");
  }
  return {
    blockNo: tip.block_no ?? 0,
    slotNo: tip.abs_slot ?? 0,
    epochNo: tip.epoch_no ?? 0,
    blockHash: tip.hash ?? "",
    fetchedAt: Date.now(),
  };
}

interface BlockfrostUtxo {
  tx_hash: string;
  output_index: number;
  amount: Array<{ unit: string; quantity: string }>;
  data_hash: string | null;
  inline_datum: string | null;
}

interface KoiosUtxo {
  tx_hash: string;
  tx_index: number;
  value: string;
  inline_datum?: { value?: unknown; bytes?: string } | null;
  asset_list?: Array<{ policy_id: string; asset_name: string; quantity: string }>;
}

/**
 * Fetches live Preprod UTxOs at the configured rwa_milestone_vault script address
 * and decodes inline VaultDatums into VaultRecords.
 */
export async function fetchPreprodVaultUtxos(config: ProviderConfig): Promise<VaultRecord[]> {
  const scriptAddress = config.vaultScriptAddress.trim();
  if (!scriptAddress) return [];

  if (config.provider === "blockfrost") {
    if (!config.blockfrostKey.trim()) {
      throw new Error("Falta NEXT_PUBLIC_BLOCKFROST_KEY para consultar UTxOs en Blockfrost Preprod.");
    }
    const headers = { project_id: config.blockfrostKey.trim() };
    const res = await fetch(`${BLOCKFROST_PREPROD_BASE}/addresses/${scriptAddress}/utxos`, {
      headers,
      cache: "no-store",
    });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`Blockfrost UTxO query failed (${res.status})`);

    const utxos = (await res.json()) as BlockfrostUtxo[];
    const records: VaultRecord[] = [];

    for (const utxo of utxos) {
      if (!utxo.data_hash) continue;
      const datumRes = await fetch(`${BLOCKFROST_PREPROD_BASE}/scripts/datum/${utxo.data_hash}`, {
        headers,
        cache: "no-store",
      });
      if (!datumRes.ok) continue;
      const datumPayload = (await datumRes.json()) as { json_value?: unknown };
      const datum = decodeVaultDatumJson(datumPayload.json_value);
      if (!datum) continue;

      const lovelaceEntry = utxo.amount.find((a) => a.unit === "lovelace");
      const lockedLovelace = BigInt(lovelaceEntry?.quantity ?? "0");
      const shareEntry = config.sharePolicyId
        ? utxo.amount.find((a) => a.unit.startsWith(config.sharePolicyId.toLowerCase()))
        : undefined;

      records.push({
        id: `${utxo.tx_hash}#${utxo.output_index}`,
        projectName: `Bóveda On-Chain #${utxo.tx_hash.slice(0, 8).toUpperCase()}`,
        assetCode: `RWA-${utxo.tx_hash.slice(0, 6).toUpperCase()}`,
        sector: "Preprod Live UTxO",
        location: "Cardano Preprod",
        utxoRef: `${utxo.tx_hash}#${utxo.output_index}`,
        scriptAddress,
        sharePolicyId: config.sharePolicyId,
        shareAssetNameHex: shareEntry ? shareEntry.unit.slice(56) : "",
        shareSupply: shareEntry ? BigInt(shareEntry.quantity) : 0n,
        lockedLovelace,
        datum,
        source: "preprod-utxo",
        status: deriveVaultStatus(datum),
        lastTxHash: utxo.tx_hash,
      });
    }

    return records;
  }

  // Koios Preprod
  const res = await fetch(`${KOIOS_PREPROD_BASE}/address_utxos`, {
    method: "POST",
    headers: buildKoiosHeaders(config.koiosToken),
    body: JSON.stringify({ _addresses: [scriptAddress], _extended: true }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Koios address_utxos failed (${res.status})`);

  const utxos = (await res.json()) as KoiosUtxo[];
  const records: VaultRecord[] = [];

  for (const utxo of utxos) {
    const datum = decodeVaultDatumJson(utxo.inline_datum?.value);
    if (!datum) continue;

    const shareAsset = config.sharePolicyId
      ? utxo.asset_list?.find((a) => a.policy_id.toLowerCase() === config.sharePolicyId.toLowerCase())
      : undefined;

    records.push({
      id: `${utxo.tx_hash}#${utxo.tx_index}`,
      projectName: `Bóveda On-Chain #${utxo.tx_hash.slice(0, 8).toUpperCase()}`,
      assetCode: `RWA-${utxo.tx_hash.slice(0, 6).toUpperCase()}`,
      sector: "Preprod Live UTxO",
      location: "Cardano Preprod",
      utxoRef: `${utxo.tx_hash}#${utxo.tx_index}`,
      scriptAddress,
      sharePolicyId: config.sharePolicyId,
      shareAssetNameHex: shareAsset?.asset_name ?? "",
      shareSupply: shareAsset ? BigInt(shareAsset.quantity) : 0n,
      lockedLovelace: BigInt(utxo.value || "0"),
      datum,
      source: "preprod-utxo",
      status: deriveVaultStatus(datum),
      lastTxHash: utxo.tx_hash,
    });
  }

  return records;
}

function decodeSettingsPausedFromJson(raw: unknown): boolean | null {
  if (!raw || typeof raw !== "object") return null;
  const outer = raw as { constructor?: unknown; fields?: unknown };
  if (outer.constructor !== 0 || !Array.isArray(outer.fields) || outer.fields.length < 1) {
    return null;
  }
  const current = outer.fields[0] as { constructor?: unknown; fields?: unknown } | undefined;
  if (!current || current.constructor !== 0 || !Array.isArray(current.fields) || current.fields.length < 1) {
    return null;
  }
  const flag = current.fields[0] as { constructor?: unknown } | undefined;
  if (flag?.constructor === 0) return false;
  if (flag?.constructor === 1) return true;
  return null;
}

/**
 * Queries the contracts-library Settings UTxO on Cardano Preprod to read `pause_protocol`.
 * Returns a resilient fallback snapshot if the network provider is temporarily unreachable.
 */
export async function fetchPreprodSettingsStatus(
  config: ProviderConfig,
  settingsAddress = DEFAULT_PREPROD_SETTINGS_ADDRESS,
  settingsPolicyId = DEFAULT_PREPROD_SETTINGS_POLICY_ID
): Promise<PreprodSettingsStatus> {
  const fallback = (error?: string): PreprodSettingsStatus => ({
    source: "fallback",
    paused: false,
    utxoRef: `${PREPROD_VERIFIED_TXS.settingsLaunch}#0`,
    settingsAddress,
    settingsPolicyId,
    fetchedAt: Date.now(),
    error,
  });

  try {
    if (config.provider === "blockfrost") {
      if (!config.blockfrostKey.trim()) {
        return fallback("Blockfrost API key no configurada; mostrando último estado verificado.");
      }
      const headers = { project_id: config.blockfrostKey.trim() };
      const res = await fetch(`${BLOCKFROST_PREPROD_BASE}/addresses/${settingsAddress}/utxos`, {
        headers,
        cache: "no-store",
      });
      if (!res.ok) return fallback(`Blockfrost Settings error (${res.status})`);
      const utxos = (await res.json()) as BlockfrostUtxo[];
      const target = utxos.find((u) =>
        u.amount.some((a) => a.unit.toLowerCase().startsWith(settingsPolicyId.toLowerCase()))
      );
      if (!target?.data_hash) return fallback("UTxO de Settings sin datum indexado.");
      const datumRes = await fetch(`${BLOCKFROST_PREPROD_BASE}/scripts/datum/${target.data_hash}`, {
        headers,
        cache: "no-store",
      });
      if (!datumRes.ok) return fallback(`Blockfrost datum error (${datumRes.status})`);
      const payload = (await datumRes.json()) as { json_value?: unknown };
      const paused = decodeSettingsPausedFromJson(payload.json_value);
      if (paused === null) return fallback("Formato de Settings datum no reconocido.");
      return {
        source: "live",
        paused,
        utxoRef: `${target.tx_hash}#${target.output_index}`,
        settingsAddress,
        settingsPolicyId,
        fetchedAt: Date.now(),
      };
    }

    const res = await fetch(`${KOIOS_PREPROD_BASE}/address_utxos`, {
      method: "POST",
      headers: buildKoiosHeaders(config.koiosToken),
      body: JSON.stringify({ _addresses: [settingsAddress], _extended: true }),
      cache: "no-store",
    });
    if (!res.ok) return fallback(`Koios Settings error (${res.status})`);
    const utxos = (await res.json()) as KoiosUtxo[];
    const target = utxos.find((u) =>
      u.asset_list?.some((a) => a.policy_id.toLowerCase() === settingsPolicyId.toLowerCase())
    );
    const paused = decodeSettingsPausedFromJson(target?.inline_datum?.value);
    if (!target || paused === null) {
      return fallback("UTxO de Settings no disponible temporalmente en Koios.");
    }
    return {
      source: "live",
      paused,
      utxoRef: `${target.tx_hash}#${target.tx_index}`,
      settingsAddress,
      settingsPolicyId,
      fetchedAt: Date.now(),
    };
  } catch (err) {
    return fallback(err instanceof Error ? err.message : "Error de red al consultar Settings.");
  }
}
