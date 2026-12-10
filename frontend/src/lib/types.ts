export type ProviderKind = "blockfrost" | "koios";

export interface ProviderConfig {
  provider: ProviderKind;
  blockfrostKey: string;
  koiosToken: string;
  network: "preprod";
  vaultScriptAddress: string;
  sharePolicyId: string;
}

export interface NetworkTip {
  blockNo: number;
  slotNo: number;
  epochNo: number;
  blockHash: string;
  fetchedAt: number;
}

/**
 * Canonical Plutus V3 VaultDatum (Constr 0, 9 fields in exact Phase 0 order).
 * All lovelace amounts and POSIX ms timestamps use bigint to match Aiken Int precision.
 */
export interface VaultDatum {
  creator: string;
  beneficiary: string;
  totalAmount: bigint;
  releasedAmount: bigint;
  milestonesTotal: number;
  milestonesCompleted: number;
  deadline: bigint;
  feeBps: number;
  treasury: string;
}

export type VaultRedeemer =
  | { kind: "ReleaseMilestone"; milestoneIndex: number }
  | { kind: "RefundExpired" }
  | { kind: "CancelByMutualConsent" };

export type MintRedeemer =
  | { kind: "MintVaultShares"; vaultIdHex: string; amount: bigint }
  | { kind: "BurnVaultShares" };

export type PlutusDataJson =
  | { constructor: number; fields: PlutusDataJson[] }
  | { int: number | string }
  | { bytes: string }
  | { list: PlutusDataJson[] };

export interface TrancheBreakdown {
  milestoneIndex: number;
  trancheLovelace: bigint;
  feeLovelace: bigint;
  beneficiaryPayoutLovelace: bigint;
  cumulativeReleasedLovelace: bigint;
  remainingLockedLovelace: bigint;
  isFinalMilestone: boolean;
}

export type VaultStatus = "active" | "completed" | "expired" | "refunded" | "cancelled";

export type VaultSource = "preprod-utxo" | "reference" | "session-draft";

export interface VaultRecord {
  id: string;
  projectName: string;
  assetCode: string;
  sector: string;
  location: string;
  utxoRef: string;
  scriptAddress: string;
  sharePolicyId: string;
  shareAssetNameHex: string;
  shareSupply: bigint;
  lockedLovelace: bigint;
  datum: VaultDatum;
  source: VaultSource;
  status: VaultStatus;
  lastTxHash?: string;
}

export type SupportedWalletKey = "lace" | "eternl" | "nami" | "vespr";

export interface DetectedWallet {
  key: SupportedWalletKey;
  label: string;
  installed: boolean;
  icon?: string;
  apiVersion?: string;
}

export interface WalletSession {
  walletKey: SupportedWalletKey;
  walletLabel: string;
  networkId: number;
  changeAddressHex: string;
  changeAddressBech32: string;
  paymentVkh: string;
  balanceLovelace: bigint;
  utxoCount: number;
  api: Cip30WalletApi;
}

export interface Cip30WalletHandle {
  name: string;
  icon?: string;
  apiVersion?: string;
  enable: () => Promise<Cip30WalletApi>;
  isEnabled?: () => Promise<boolean>;
}

export interface Cip30WalletApi {
  getNetworkId: () => Promise<number>;
  getBalance: () => Promise<string>;
  getUsedAddresses: () => Promise<string[]>;
  getUnusedAddresses?: () => Promise<string[]>;
  getChangeAddress: () => Promise<string>;
  getUtxos: () => Promise<string[] | undefined>;
  signTx?: (tx: string, partialSign?: boolean) => Promise<string>;
  submitTx?: (tx: string) => Promise<string>;
  signData?: (addr: string, payload: string) => Promise<{ signature: string; key: string }>;
}
