import { extractPaymentVkh, hexAddressToBech32, hexToBytes } from "./plutus";
import type {
  Cip30WalletHandle,
  DetectedWallet,
  SupportedWalletKey,
  WalletSession,
} from "./types";

declare global {
  interface Window {
    cardano?: Record<string, Cip30WalletHandle | undefined>;
  }
}

const SUPPORTED_WALLETS: Array<{ key: SupportedWalletKey; label: string }> = [
  { key: "lace", label: "Lace" },
  { key: "eternl", label: "Eternl" },
  { key: "nami", label: "Nami" },
  { key: "vespr", label: "Vespr" },
];

export function detectCip30Wallets(): DetectedWallet[] {
  if (typeof window === "undefined") {
    return SUPPORTED_WALLETS.map((w) => ({ ...w, installed: false }));
  }

  const cardano = window.cardano;
  return SUPPORTED_WALLETS.map((w) => {
    const handle = cardano?.[w.key];
    return {
      key: w.key,
      label: w.label,
      installed: Boolean(handle && typeof handle.enable === "function"),
      icon: handle?.icon,
      apiVersion: handle?.apiVersion,
    };
  });
}

/**
 * Decodes the lovelace integer from a CIP-30 CBOR hex balance.
 * CIP-30 getBalance() returns either a CBOR unsigned integer (major type 0)
 * or a 2-element CBOR array [coin, multiAsset] (0x82 followed by major type 0).
 */
export function decodeCip30BalanceLovelace(cborHex: string): bigint {
  const bytes = hexToBytes(cborHex);
  if (!bytes || bytes.length === 0) return 0n;

  let offset = 0;
  // Unwrap 2-element array [coin, multiasset] if present (major type 4, len 2 -> 0x82)
  if (bytes[offset] === 0x82) {
    offset += 1;
  }

  if (offset >= bytes.length) return 0n;
  const first = bytes[offset];
  const majorType = first >>> 5;
  const additional = first & 0x1f;
  if (majorType !== 0) return 0n;

  if (additional < 24) return BigInt(additional);
  const byteLen = additional === 24 ? 1 : additional === 25 ? 2 : additional === 26 ? 4 : additional === 27 ? 8 : 0;
  if (byteLen === 0 || offset + 1 + byteLen > bytes.length) return 0n;

  let result = 0n;
  for (let i = 0; i < byteLen; i++) {
    result = (result << 8n) | BigInt(bytes[offset + 1 + i]);
  }
  return result;
}

export async function connectCip30Wallet(walletKey: SupportedWalletKey): Promise<WalletSession> {
  if (typeof window === "undefined" || !window.cardano) {
    throw new Error("Entorno de navegador sin extensión CIP-30 disponible.");
  }

  const handle = window.cardano[walletKey];
  if (!handle || typeof handle.enable !== "function") {
    throw new Error(`Wallet ${walletKey} no detectada en window.cardano.`);
  }

  const api = await handle.enable();
  const networkId = await api.getNetworkId();

  const usedAddresses = await api.getUsedAddresses();
  const changeAddressHex = (await api.getChangeAddress()) || usedAddresses[0] || "";
  const changeAddressBech32 = hexAddressToBech32(changeAddressHex, networkId);
  const parsedVkh = extractPaymentVkh(changeAddressHex);

  let balanceLovelace = 0n;
  try {
    const balanceHex = await api.getBalance();
    balanceLovelace = decodeCip30BalanceLovelace(balanceHex);
  } catch {
    balanceLovelace = 0n;
  }

  let utxoCount = 0;
  try {
    const utxos = await api.getUtxos();
    utxoCount = utxos?.length ?? 0;
  } catch {
    utxoCount = 0;
  }

  const meta = SUPPORTED_WALLETS.find((w) => w.key === walletKey);

  return {
    walletKey,
    walletLabel: meta?.label ?? handle.name ?? walletKey,
    networkId,
    changeAddressHex,
    changeAddressBech32,
    paymentVkh: parsedVkh?.vkh ?? "",
    balanceLovelace,
    utxoCount,
    api,
  };
}
