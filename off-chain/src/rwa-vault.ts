import {
  applyParamsToScript,
  builtinByteString,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  type IFetcher,
  mConStr0,
  mConStr1,
  mConStr2,
  mint,
  networkConfig,
  type NetworkInput,
  output,
  outputReference,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  serializePlutusScript,
  spend,
  stringToHex,
  TxBuilder,
  type TxPart,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";

import {
  type Blueprint,
  bundledBlueprint,
  findSettingsUtxo,
  findValidator,
  type GiftCardProvider,
  LANGUAGE_VERSION,
  type SeedUtxo,
  type SettingsRef,
} from "./contract.js";

/** Maximum allowed protocol fee in basis points (10.00%). */
export const MAX_FEE_BPS = 1000n;
/** Denominator for basis-point fee calculations (100.00%). */
export const BPS_DENOMINATOR = 10_000n;

/** Compiled Plutus V3 validators for the RWA Milestone Vault protocol. */
export type RwaVaultValidators = {
  /** Spending validator: `rwa_milestone_vault.rwa_milestone_vault.spend` */
  milestoneVault: string;
  /** Minting policy: `vault_share_policy.vault_share_policy.mint` */
  sharePolicy: string;
};

/**
 * Canonical on-chain VaultDatum (Constr 0, 9 fields in exact CIP-57 order):
 *   0: creator (28-byte hex VerificationKeyHash)
 *   1: beneficiary (28-byte hex VerificationKeyHash)
 *   2: total_amount (lovelace)
 *   3: released_amount (lovelace)
 *   4: milestones_total (>= 1)
 *   5: milestones_completed (0..milestones_total)
 *   6: deadline (POSIX ms)
 *   7: fee_bps (0..1000)
 *   8: treasury (28-byte hex VerificationKeyHash)
 */
export type VaultDatum = {
  creator: string;
  beneficiary: string;
  totalAmount: bigint;
  releasedAmount: bigint;
  milestonesTotal: number;
  milestonesCompleted: number;
  deadline: number;
  feeBps: number;
  treasury: string;
};

export type VaultRedeemer =
  | { kind: "ReleaseMilestone"; milestoneIndex: number }
  | { kind: "RefundExpired" }
  | { kind: "CancelByMutualConsent" };

export type MintRedeemer =
  | { kind: "MintVaultShares"; vaultId: string; amount: bigint }
  | { kind: "BurnVaultShares" };

export type TrancheCalculation = {
  /** 1-based milestone index being released. */
  milestoneIndex: number;
  /** Whether this is the final milestone (absorbs integer-division remainder). */
  isFinalMilestone: boolean;
  /** Gross lovelace released in this tranche. */
  tranche: bigint;
  /** Protocol fee sent to treasury (`tranche * feeBps / 10_000`). */
  fee: bigint;
  /** Net lovelace sent to beneficiary (`tranche - fee`). */
  beneficiaryPayout: bigint;
  /** Remaining lovelace that must stay locked in the continuing vault UTxO. */
  remainingAmount: bigint;
  /** Next cumulative `released_amount` after this tranche. */
  nextReleasedAmount: bigint;
};

export type RwaVaultScripts = {
  vaultScript: string;
  vaultScriptHash: string;
  vaultAddress: string;
  sharePolicyScript?: string;
  sharePolicyId?: string;
};

export type RwaVaultContractInput = {
  provider: GiftCardProvider;
  network: NetworkInput;
  wallet: TxWallet;
  settings: SettingsRef;
  /** Optional blueprint override (defaults to `bundledBlueprint`). */
  blueprint?: Blueprint;
};

type PlutusJsonNode = {
  constructor?: number | bigint;
  fields?: PlutusJsonNode[];
  bytes?: string;
  int?: number | bigint;
};

function constrIndex(node: PlutusJsonNode | undefined): number | null {
  const idx = node?.constructor;
  return typeof idx === "number" || typeof idx === "bigint" ? Number(idx) : null;
}

function expectBytes(node: PlutusJsonNode | undefined, field: string): string {
  if (typeof node?.bytes !== "string") {
    throw new Error(`Invalid Plutus data: expected bytes for "${field}"`);
  }
  return node.bytes;
}

function expectBigInt(node: PlutusJsonNode | undefined, field: string): bigint {
  if (typeof node?.int !== "number" && typeof node?.int !== "bigint") {
    throw new Error(`Invalid Plutus data: expected integer for "${field}"`);
  }
  return BigInt(node.int);
}

function assertKeyHash(hex: string, label: string): void {
  if (!/^[0-9a-fA-F]{56}$/.test(hex)) {
    throw new Error(`${label} must be a 28-byte (56 hex char) key hash, got "${hex}"`);
  }
}

/** Resolve a payment verification key hash from either a bech32 address or raw 56-char hex. */
export function resolveKeyHash(addressOrHash: string): string {
  if (/^[0-9a-fA-F]{56}$/.test(addressOrHash)) {
    return addressOrHash.toLowerCase();
  }
  const { pubKeyHash } = deserializeAddress(addressOrHash);
  if (!pubKeyHash) {
    throw new Error(`Address "${addressOrHash}" does not contain a payment key hash`);
  }
  return pubKeyHash;
}

/** Build a bech32 enterprise address from a 28-byte verification key hash. */
export function enterpriseAddressFromKeyHash(
  keyHash: string,
  networkId: 0 | 1,
): string {
  assertKeyHash(keyHash, "keyHash");
  return serializeAddressObj(pubKeyAddress(keyHash.toLowerCase()), networkId);
}

/** Serialize `VaultDatum` to Mesh Plutus Data (`Constr 0` with 9 positional fields). */
export function serializeVaultDatum(datum: VaultDatum): Data {
  assertKeyHash(datum.creator, "creator");
  assertKeyHash(datum.beneficiary, "beneficiary");
  assertKeyHash(datum.treasury, "treasury");
  if (datum.totalAmount <= 0n) {
    throw new Error("totalAmount must be greater than 0");
  }
  if (datum.releasedAmount < 0n || datum.releasedAmount > datum.totalAmount) {
    throw new Error("releasedAmount must be within [0, totalAmount]");
  }
  if (!Number.isInteger(datum.milestonesTotal) || datum.milestonesTotal < 1) {
    throw new Error("milestonesTotal must be an integer >= 1");
  }
  if (
    !Number.isInteger(datum.milestonesCompleted) ||
    datum.milestonesCompleted < 0 ||
    datum.milestonesCompleted > datum.milestonesTotal
  ) {
    throw new Error("milestonesCompleted must be within [0, milestonesTotal]");
  }
  if (!Number.isInteger(datum.feeBps) || datum.feeBps < 0 || BigInt(datum.feeBps) > MAX_FEE_BPS) {
    throw new Error(`feeBps must be an integer within [0, ${MAX_FEE_BPS}]`);
  }

  return mConStr0([
    datum.creator.toLowerCase(),
    datum.beneficiary.toLowerCase(),
    datum.totalAmount,
    datum.releasedAmount,
    BigInt(datum.milestonesTotal),
    BigInt(datum.milestonesCompleted),
    BigInt(datum.deadline),
    BigInt(datum.feeBps),
    datum.treasury.toLowerCase(),
  ]);
}

/** Deserialize CBOR-encoded inline Plutus data into `VaultDatum`. */
export function deserializeVaultDatum(datumCbor: string): VaultDatum {
  const json = deserializeDatum<PlutusJsonNode>(datumCbor);
  if (constrIndex(json) !== 0 || !Array.isArray(json.fields) || json.fields.length !== 9) {
    throw new Error("Invalid VaultDatum: expected Constr 0 with 9 fields");
  }
  const f = json.fields;
  return {
    creator: expectBytes(f[0], "creator"),
    beneficiary: expectBytes(f[1], "beneficiary"),
    totalAmount: expectBigInt(f[2], "total_amount"),
    releasedAmount: expectBigInt(f[3], "released_amount"),
    milestonesTotal: Number(expectBigInt(f[4], "milestones_total")),
    milestonesCompleted: Number(expectBigInt(f[5], "milestones_completed")),
    deadline: Number(expectBigInt(f[6], "deadline")),
    feeBps: Number(expectBigInt(f[7], "fee_bps")),
    treasury: expectBytes(f[8], "treasury"),
  };
}

/** Serialize `VaultRedeemer` (`ReleaseMilestone` = Constr 0, `RefundExpired` = Constr 1, `CancelByMutualConsent` = Constr 2). */
export function serializeVaultRedeemer(redeemer: VaultRedeemer): Data {
  switch (redeemer.kind) {
    case "ReleaseMilestone":
      if (!Number.isInteger(redeemer.milestoneIndex) || redeemer.milestoneIndex < 1) {
        throw new Error("milestoneIndex must be a 1-based integer >= 1");
      }
      return mConStr0([BigInt(redeemer.milestoneIndex)]);
    case "RefundExpired":
      return mConStr1([]);
    case "CancelByMutualConsent":
      return mConStr2([]);
  }
}

/** Deserialize CBOR-encoded Plutus data into `VaultRedeemer`. */
export function deserializeVaultRedeemer(redeemerCbor: string): VaultRedeemer {
  const json = deserializeDatum<PlutusJsonNode>(redeemerCbor);
  const idx = constrIndex(json);
  if (idx === 0 && json.fields?.length === 1) {
    return {
      kind: "ReleaseMilestone",
      milestoneIndex: Number(expectBigInt(json.fields[0], "milestone_index")),
    };
  }
  if (idx === 1 && (json.fields?.length ?? 0) === 0) {
    return { kind: "RefundExpired" };
  }
  if (idx === 2 && (json.fields?.length ?? 0) === 0) {
    return { kind: "CancelByMutualConsent" };
  }
  throw new Error(`Invalid VaultRedeemer constructor: ${String(idx)}`);
}

/** Serialize `MintRedeemer` (`MintVaultShares` = Constr 0, `BurnVaultShares` = Constr 1). */
export function serializeMintRedeemer(redeemer: MintRedeemer): Data {
  switch (redeemer.kind) {
    case "MintVaultShares":
      if (redeemer.amount <= 0n) {
        throw new Error("MintVaultShares amount must be > 0");
      }
      return mConStr0([redeemer.vaultId, redeemer.amount]);
    case "BurnVaultShares":
      return mConStr1([]);
  }
}

/** Deserialize CBOR-encoded Plutus data into `MintRedeemer`. */
export function deserializeMintRedeemer(redeemerCbor: string): MintRedeemer {
  const json = deserializeDatum<PlutusJsonNode>(redeemerCbor);
  const idx = constrIndex(json);
  if (idx === 0 && json.fields?.length === 2) {
    return {
      kind: "MintVaultShares",
      vaultId: expectBytes(json.fields[0], "vault_id"),
      amount: expectBigInt(json.fields[1], "amount"),
    };
  }
  if (idx === 1 && (json.fields?.length ?? 0) === 0) {
    return { kind: "BurnVaultShares" };
  }
  throw new Error(`Invalid MintRedeemer constructor: ${String(idx)}`);
}

/**
 * Pure financial calculation matching the on-chain Aiken formula:
 * - For `k < milestones_total`: `tranche = total_amount / milestones_total` (integer division)
 * - For `k == milestones_total`: `tranche = total_amount - released_amount` (absorbs division remainder)
 * - `fee = tranche * fee_bps / 10_000`
 * - `beneficiary_payout = tranche - fee`
 */
export function calculateTranche(datum: Pick<
  VaultDatum,
  "totalAmount" | "releasedAmount" | "milestonesTotal" | "milestonesCompleted" | "feeBps"
>): TrancheCalculation {
  const nextIndex = datum.milestonesCompleted + 1;
  if (nextIndex > datum.milestonesTotal) {
    throw new Error(
      `All ${datum.milestonesTotal} milestones have already been completed`,
    );
  }
  const isFinalMilestone = nextIndex === datum.milestonesTotal;
  const tranche = isFinalMilestone
    ? datum.totalAmount - datum.releasedAmount
    : datum.totalAmount / BigInt(datum.milestonesTotal);

  const fee = (tranche * BigInt(datum.feeBps)) / BPS_DENOMINATOR;
  const beneficiaryPayout = tranche - fee;
  const nextReleasedAmount = datum.releasedAmount + tranche;
  const remainingAmount = datum.totalAmount - nextReleasedAmount;

  return {
    milestoneIndex: nextIndex,
    isFinalMilestone,
    tranche,
    fee,
    beneficiaryPayout,
    remainingAmount,
    nextReleasedAmount,
  };
}

/** Extract the RWA Milestone Vault spending validator and share minting policy from a blueprint. */
export function getRwaVaultValidators(blueprint: Blueprint): RwaVaultValidators {
  return {
    milestoneVault: findValidator(blueprint, "rwa_milestone_vault.spend"),
    sharePolicy: findValidator(blueprint, "vault_share_policy.mint"),
  };
}

/** Extract RWA validators from the build-time bundled blueprint. */
export function getBundledRwaVaultValidators(): RwaVaultValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build on-chain (`just build-on-chain`) first.",
    );
  }
  return getRwaVaultValidators(bundledBlueprint);
}

/**
 * Pure derivation of the parameterised `rwa_milestone_vault` script, its hash,
 * its bech32 address, and (when `seedUtxo` is provided) the one-shot
 * `vault_share_policy` script and policy ID.
 */
export function getRwaVaultScripts(options: {
  settings: Pick<SettingsRef, "policyId" | "tokenName">;
  networkId: 0 | 1;
  seedUtxo?: SeedUtxo;
  blueprint?: Blueprint;
}): RwaVaultScripts {
  const validators = options.blueprint
    ? getRwaVaultValidators(options.blueprint)
    : getBundledRwaVaultValidators();

  const vaultScript = applyParamsToScript(
    validators.milestoneVault,
    [
      builtinByteString(options.settings.policyId),
      builtinByteString(options.settings.tokenName),
    ],
    "JSON",
  );
  const vaultScriptHash = resolveScriptHash(vaultScript, LANGUAGE_VERSION);
  const { address: vaultAddress } = serializePlutusScript(
    { code: vaultScript, version: LANGUAGE_VERSION },
    undefined,
    options.networkId,
  );

  if (!options.seedUtxo) {
    return { vaultScript, vaultScriptHash, vaultAddress };
  }

  const sharePolicyScript = applyParamsToScript(
    validators.sharePolicy,
    [
      outputReference(options.seedUtxo.txHash, options.seedUtxo.outputIndex),
      builtinByteString(vaultScriptHash),
    ],
    "JSON",
  );
  const sharePolicyId = resolveScriptHash(sharePolicyScript, LANGUAGE_VERSION);

  return {
    vaultScript,
    vaultScriptHash,
    vaultAddress,
    sharePolicyScript,
    sharePolicyId,
  };
}

export type CreateVaultParams = {
  /** Beneficiary address (bech32) or 28-byte verification key hash. */
  beneficiary: string;
  /** Treasury address (bech32) or 28-byte verification key hash. */
  treasury: string;
  /** Total lovelace to lock in the milestone vault. */
  totalAmount: bigint;
  /** Total number of sequential milestones (>= 1). */
  milestonesTotal: number;
  /** Deadline in POSIX milliseconds after which RefundExpired is permitted. */
  deadline: number;
  /** Protocol fee in basis points (e.g. 50 = 0.50%, range 0..1000). */
  feeBps: number;
  /** Optional creator override; defaults to the connected wallet's payment key hash. */
  creator?: string;
};

export type MintSharesParams = CreateVaultParams & {
  /** Human-readable or hex vault identifier used as asset name. */
  vaultId: string;
  /** Set true if `vaultId` is already hex-encoded (defaults to UTF-8 string). */
  vaultIdIsHex?: boolean;
  /** Number of fractional share tokens to mint (> 0). */
  shareAmount: bigint;
  /** Optional recipient address for minted shares; defaults to wallet change address. */
  recipientAddress?: string;
};

export type ReleaseMilestoneParams = {
  vaultUtxo: UTxO;
  /** Optional explicit beneficiary address; defaults to enterprise address of `datum.beneficiary`. */
  beneficiaryAddress?: string;
  /** Optional explicit treasury address; defaults to enterprise address of `datum.treasury`. */
  treasuryAddress?: string;
};

export type RefundVaultParams = {
  vaultUtxo: UTxO;
  /** Earliest POSIX ms for tx validity (`from`); must be > `datum.deadline`. */
  validFromMs?: number;
  /** Optional explicit creator address; defaults to enterprise address of `datum.creator`. */
  creatorAddress?: string;
};

export type CancelVaultParams = {
  vaultUtxo: UTxO;
  /** Optional explicit creator address; defaults to enterprise address of `datum.creator`. */
  creatorAddress?: string;
};

/**
 * MeshJS v2 off-chain client for the RWA Milestone Vault & Share Policy.
 * Framework-agnostic (no Node `fs` imports) so it can run in Node or browsers.
 */
export class RwaVaultContract {
  private readonly provider: GiftCardProvider;
  private readonly wallet: TxWallet;
  private readonly settings: SettingsRef;
  private readonly networkId: 0 | 1;
  private readonly builder: TxBuilder;
  private readonly blueprint?: Blueprint;

  constructor(input: RwaVaultContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.blueprint = input.blueprint;
  }

  /** Derive the vault script/address and (optionally) one-shot share policy for `seedUtxo`. */
  getScripts(seedUtxo?: SeedUtxo): RwaVaultScripts {
    return getRwaVaultScripts({
      settings: this.settings,
      networkId: this.networkId,
      seedUtxo,
      blueprint: this.blueprint,
    });
  }

  /**
   * Lock `totalAmount` lovelace into `rwa_milestone_vault` with an initial `VaultDatum`.
   */
  createVault = async (
    params: CreateVaultParams,
  ): Promise<{ built: BuiltTx; datum: VaultDatum; vaultAddress: string }> => {
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    const creator = params.creator
      ? resolveKeyHash(params.creator)
      : resolveKeyHash(changeAddress);

    const datum: VaultDatum = {
      creator,
      beneficiary: resolveKeyHash(params.beneficiary),
      totalAmount: params.totalAmount,
      releasedAmount: 0n,
      milestonesTotal: params.milestonesTotal,
      milestonesCompleted: 0,
      deadline: params.deadline,
      feeBps: params.feeBps,
      treasury: resolveKeyHash(params.treasury),
    };

    const { vaultAddress } = this.getScripts();
    const built = await this.builder.build(
      [
        output({
          address: vaultAddress,
          value: { lovelace: params.totalAmount },
          datum: {
            type: "inline",
            data: serializeVaultDatum(datum),
          },
          label: "rwaVault",
        }),
      ],
      { payer: this.wallet },
    );

    return { built, datum, vaultAddress };
  };

  /**
   * Atomic vault creation + one-shot fractional share minting via `vault_share_policy`.
   * Spends a wallet seed UTxO, mints `shareAmount` tokens named `vaultId`, and
   * locks `totalAmount` lovelace with the initial `VaultDatum` at `vaultAddress`.
   */
  mintShares = async (
    params: MintSharesParams,
  ): Promise<{
    built: BuiltTx;
    datum: VaultDatum;
    policyId: string;
    unit: string;
    vaultAddress: string;
  }> => {
    const { utxos, changeAddress } = await this.builder.readPayer(this.wallet);
    const seed = utxos[0];
    if (seed === undefined) {
      throw new Error("No UTxOs found in wallet to seed vault_share_policy");
    }

    const creator = params.creator
      ? resolveKeyHash(params.creator)
      : resolveKeyHash(changeAddress);

    const datum: VaultDatum = {
      creator,
      beneficiary: resolveKeyHash(params.beneficiary),
      totalAmount: params.totalAmount,
      releasedAmount: 0n,
      milestonesTotal: params.milestonesTotal,
      milestonesCompleted: 0,
      deadline: params.deadline,
      feeBps: params.feeBps,
      treasury: resolveKeyHash(params.treasury),
    };

    const vaultIdHex = params.vaultIdIsHex
      ? params.vaultId.toLowerCase()
      : stringToHex(params.vaultId);

    const { vaultAddress, sharePolicyScript, sharePolicyId } = this.getScripts({
      txHash: seed.txHash,
      outputIndex: seed.outputIndex,
    });
    if (!sharePolicyScript || !sharePolicyId) {
      throw new Error("Failed to derive vault_share_policy script");
    }

    const unit = sharePolicyId + vaultIdHex;
    const recipient = params.recipientAddress ?? changeAddress;

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seed, label: "shareSeed" }),
        mint.plutus({
          script: { code: sharePolicyScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: serializeMintRedeemer({
              kind: "MintVaultShares",
              vaultId: vaultIdHex,
              amount: params.shareAmount,
            }),
          },
          assets: { [vaultIdHex]: params.shareAmount },
        }),
        output({
          address: vaultAddress,
          value: { lovelace: params.totalAmount },
          datum: {
            type: "inline",
            data: serializeVaultDatum(datum),
          },
          label: "rwaVault",
        }),
        output({
          address: recipient,
          value: { [unit]: params.shareAmount },
          label: "vaultShares",
        }),
      ],
      { payer: this.wallet },
    );

    return { built, datum, policyId: sharePolicyId, unit, vaultAddress };
  };

  /**
   * Release the next sequential milestone tranche.
   * Attaches the contracts-library Settings UTxO as a reference input (enforcing
   * `!settings.pause_protocol`), requires `creator` signature, pays beneficiary
   * (`tranche - fee`) and treasury (`fee` if > 0), and produces the continuing
   * vault UTxO when milestones remain.
   */
  releaseMilestone = async (
    params: ReleaseMilestoneParams,
  ): Promise<{ built: BuiltTx; calculation: TrancheCalculation; nextDatum?: VaultDatum }> => {
    if (!params.vaultUtxo.output.plutusData) {
      throw new Error("Vault UTxO is missing an inline VaultDatum");
    }
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (!settingsUtxo) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. Launch Settings first.`,
      );
    }

    const datum = deserializeVaultDatum(params.vaultUtxo.output.plutusData);
    const calc = calculateTranche(datum);
    const { vaultScript, vaultAddress } = this.getScripts();

    const beneficiaryAddress =
      params.beneficiaryAddress ??
      enterpriseAddressFromKeyHash(datum.beneficiary, this.networkId);
    const treasuryAddress =
      params.treasuryAddress ??
      enterpriseAddressFromKeyHash(datum.treasury, this.networkId);

    const parts: TxPart[] = [
      spend.plutus({
        utxo: params.vaultUtxo,
        script: { code: vaultScript, version: LANGUAGE_VERSION },
        redeemer: {
          data: serializeVaultRedeemer({
            kind: "ReleaseMilestone",
            milestoneIndex: calc.milestoneIndex,
          }),
        },
        label: "rwaVaultIn",
      }),
      referenceInput({ utxo: settingsUtxo, label: "protocolSettings" }),
      guard.pubKey({ keyHash: datum.creator }),
      output({
        address: beneficiaryAddress,
        value: { lovelace: calc.beneficiaryPayout },
        label: "beneficiaryTranche",
      }),
    ];

    if (calc.fee > 0n) {
      parts.push(
        output({
          address: treasuryAddress,
          value: { lovelace: calc.fee },
          label: "protocolFee",
        }),
      );
    }

    let nextDatum: VaultDatum | undefined;
    if (!calc.isFinalMilestone) {
      nextDatum = {
        ...datum,
        releasedAmount: calc.nextReleasedAmount,
        milestonesCompleted: calc.milestoneIndex,
      };
      parts.push(
        output({
          address: vaultAddress,
          value: { lovelace: calc.remainingAmount },
          datum: {
            type: "inline",
            data: serializeVaultDatum(nextDatum),
          },
          label: "rwaVaultContinuing",
        }),
      );
    }

    const built = await this.builder.build(parts, { payer: this.wallet });
    return { built, calculation: calc, nextDatum };
  };

  /**
   * Refund remaining locked capital to `creator` after `datum.deadline`.
   * Sets `validity({ from })` strictly past `deadline` and requires `creator` signature.
   */
  refundVault = async (params: RefundVaultParams): Promise<BuiltTx> => {
    if (!params.vaultUtxo.output.plutusData) {
      throw new Error("Vault UTxO is missing an inline VaultDatum");
    }
    const datum = deserializeVaultDatum(params.vaultUtxo.output.plutusData);
    const remainingAmount = datum.totalAmount - datum.releasedAmount;
    const { vaultScript } = this.getScripts();
    const creatorAddress =
      params.creatorAddress ??
      enterpriseAddressFromKeyHash(datum.creator, this.networkId);

    const validFrom = params.validFromMs ?? Math.max(Date.now(), datum.deadline + 1_000);
    if (validFrom <= datum.deadline) {
      throw new Error(
        `validFromMs (${validFrom}) must be strictly greater than deadline (${datum.deadline})`,
      );
    }

    return this.builder.build(
      [
        spend.plutus({
          utxo: params.vaultUtxo,
          script: { code: vaultScript, version: LANGUAGE_VERSION },
          redeemer: { data: serializeVaultRedeemer({ kind: "RefundExpired" }) },
          label: "rwaVaultRefund",
        }),
        validity({ from: validFrom }),
        guard.pubKey({ keyHash: datum.creator }),
        output({
          address: creatorAddress,
          value: { lovelace: remainingAmount },
          label: "creatorRefund",
        }),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * Cancel a vault before deadline by mutual consent of `creator` and `beneficiary`.
   * Requires both signatures in `extra_signatories` and returns remaining balance to `creator`.
   */
  cancelVault = async (params: CancelVaultParams): Promise<BuiltTx> => {
    if (!params.vaultUtxo.output.plutusData) {
      throw new Error("Vault UTxO is missing an inline VaultDatum");
    }
    const datum = deserializeVaultDatum(params.vaultUtxo.output.plutusData);
    const remainingAmount = datum.totalAmount - datum.releasedAmount;
    const { vaultScript } = this.getScripts();
    const creatorAddress =
      params.creatorAddress ??
      enterpriseAddressFromKeyHash(datum.creator, this.networkId);

    const parts: TxPart[] = [
      spend.plutus({
        utxo: params.vaultUtxo,
        script: { code: vaultScript, version: LANGUAGE_VERSION },
        redeemer: { data: serializeVaultRedeemer({ kind: "CancelByMutualConsent" }) },
        label: "rwaVaultCancel",
      }),
      guard.pubKey({ keyHash: datum.creator }),
      output({
        address: creatorAddress,
        value: { lovelace: remainingAmount },
        label: "creatorCancelReturn",
      }),
    ];

    if (datum.beneficiary.toLowerCase() !== datum.creator.toLowerCase()) {
      parts.push(guard.pubKey({ keyHash: datum.beneficiary }));
    }

    return this.builder.build(parts, { payer: this.wallet });
  };

  /** Query all active UTxOs locked at this vault's script address. */
  fetchVaultUtxos = async (): Promise<UTxO[]> => {
    const { vaultAddress } = this.getScripts();
    return this.provider.fetchAddressUTxOs(vaultAddress);
  };

  /** Helper to fetch a specific vault UTxO created by `txHash`. */
  getVaultUtxo = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.provider.fetchUTxOs(txHash);
    return utxos.find((u) => u.output.plutusData !== undefined);
  };
}

/** Query and decode all active vaults at a given `vaultAddress` without requiring a wallet. */
export async function fetchActiveVaults(
  fetcher: IFetcher,
  vaultAddress: string,
): Promise<Array<{ utxo: UTxO; datum: VaultDatum }>> {
  const utxos = await fetcher.fetchAddressUTxOs(vaultAddress);
  const results: Array<{ utxo: UTxO; datum: VaultDatum }> = [];
  for (const utxo of utxos) {
    if (!utxo.output.plutusData) continue;
    try {
      results.push({ utxo, datum: deserializeVaultDatum(utxo.output.plutusData) });
    } catch {
      // Ignore UTxOs at the script address that do not carry a valid VaultDatum.
    }
  }
  return results;
}
