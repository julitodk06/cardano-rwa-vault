import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint, type SettingsRef } from "./contract.js";
import {
  calculateTranche,
  deserializeMintRedeemer,
  deserializeVaultDatum,
  deserializeVaultRedeemer,
  enterpriseAddressFromKeyHash,
  getBundledRwaVaultValidators,
  getRwaVaultScripts,
  resolveKeyHash,
  serializeMintRedeemer,
  serializeVaultDatum,
  serializeVaultRedeemer,
  type MintRedeemer,
  type VaultDatum,
  type VaultRedeemer,
} from "./rwa-vault.js";
import { settingsRefFor } from "./settings.js";

const bundled = hasBundledBlueprint();

const CREATOR_VKH = "11111111111111111111111111111111111111111111111111111111";
const BENEFICIARY_VKH = "22222222222222222222222222222222222222222222222222222222";
const TREASURY_VKH = "33333333333333333333333333333333333333333333333333333333";

const SEED_UTXO = {
  txHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  outputIndex: 0,
};

function makeSettingsRef(outputIndex: number): SettingsRef {
  return settingsRefFor(
    {
      seedUtxo: { ...SEED_UTXO, outputIndex },
      authKeyHash: CREATOR_VKH,
      applyDelay: 0,
    },
    0,
  );
}

describe("RWA Milestone Vault — Plutus Data codecs", () => {
  it("round-trips VaultDatum with exact CIP-57 Constr 0 field order", () => {
    // Residencia Puerto Norte — Obra Gruesa: 250,000 ADA across 4 milestones, 50 bps fee
    const datum: VaultDatum = {
      creator: CREATOR_VKH,
      beneficiary: BENEFICIARY_VKH,
      totalAmount: 250_000_000_000n,
      releasedAmount: 62_500_000_000n,
      milestonesTotal: 4,
      milestonesCompleted: 1,
      deadline: 1_798_761_600_000,
      feeBps: 50,
      treasury: TREASURY_VKH,
    };

    const cbor = serializeData(serializeVaultDatum(datum));
    const decoded = deserializeVaultDatum(cbor);
    expect(decoded).toEqual(datum);
  });

  it("rejects out-of-range feeBps or invalid key hashes on VaultDatum serialization", () => {
    const base: VaultDatum = {
      creator: CREATOR_VKH,
      beneficiary: BENEFICIARY_VKH,
      totalAmount: 100_000_000n,
      releasedAmount: 0n,
      milestonesTotal: 3,
      milestonesCompleted: 0,
      deadline: 1_798_761_600_000,
      feeBps: 50,
      treasury: TREASURY_VKH,
    };

    expect(() => serializeVaultDatum({ ...base, feeBps: 1001 })).toThrow(/feeBps/);
    expect(() => serializeVaultDatum({ ...base, creator: "deadbeef" })).toThrow(/creator/);
    expect(() => serializeVaultDatum({ ...base, milestonesTotal: 0 })).toThrow(/milestonesTotal/);
  });

  it("round-trips all VaultRedeemer variants (Constr 0, 1, 2)", () => {
    const cases: VaultRedeemer[] = [
      { kind: "ReleaseMilestone", milestoneIndex: 1 },
      { kind: "ReleaseMilestone", milestoneIndex: 4 },
      { kind: "RefundExpired" },
      { kind: "CancelByMutualConsent" },
    ];

    for (const redeemer of cases) {
      const cbor = serializeData(serializeVaultRedeemer(redeemer));
      expect(deserializeVaultRedeemer(cbor)).toEqual(redeemer);
    }
  });

  it("round-trips MintVaultShares and BurnVaultShares redeemers", () => {
    const vaultIdHex = Buffer.from("PUERTO-NORTE-OBRA-GRUESA-01", "utf8").toString("hex");
    const cases: MintRedeemer[] = [
      { kind: "MintVaultShares", vaultId: vaultIdHex, amount: 10_000n },
      { kind: "BurnVaultShares" },
    ];

    for (const redeemer of cases) {
      const cbor = serializeData(serializeMintRedeemer(redeemer));
      expect(deserializeMintRedeemer(cbor)).toEqual(redeemer);
    }
  });

  it("resolves verification key hashes from enterprise addresses and raw hex", () => {
    const addr = enterpriseAddressFromKeyHash(BENEFICIARY_VKH, 0);
    expect(addr.startsWith("addr_test1")).toBe(true);
    expect(resolveKeyHash(addr)).toBe(BENEFICIARY_VKH);
    expect(resolveKeyHash(BENEFICIARY_VKH.toUpperCase())).toBe(BENEFICIARY_VKH);
  });
});

describe("RWA Milestone Vault — tranche and fee calculations", () => {
  it("computes exact 50 bps fee on 250,000 ADA / 4 milestones (Residencia Puerto Norte)", () => {
    const calc = calculateTranche({
      totalAmount: 250_000_000_000n,
      releasedAmount: 0n,
      milestonesTotal: 4,
      milestonesCompleted: 0,
      feeBps: 50,
    });

    expect(calc.milestoneIndex).toBe(1);
    expect(calc.isFinalMilestone).toBe(false);
    expect(calc.tranche).toBe(62_500_000_000n);
    expect(calc.fee).toBe(312_500_000n); // 312.5 ADA
    expect(calc.beneficiaryPayout).toBe(62_187_500_000n);
    expect(calc.remainingAmount).toBe(187_500_000_000n);
    expect(calc.nextReleasedAmount).toBe(62_500_000_000n);
  });

  it("absorbs integer division remainder on the final milestone (Parque Solar Cuyo Fase II)", () => {
    // 100 ADA divided into 3 milestones: 33_333_333 + 33_333_333 + 33_333_334 = 100_000_000
    const m1 = calculateTranche({
      totalAmount: 100_000_000n,
      releasedAmount: 0n,
      milestonesTotal: 3,
      milestonesCompleted: 0,
      feeBps: 50,
    });
    expect(m1.tranche).toBe(33_333_333n);
    expect(m1.isFinalMilestone).toBe(false);

    const m2 = calculateTranche({
      totalAmount: 100_000_000n,
      releasedAmount: m1.nextReleasedAmount,
      milestonesTotal: 3,
      milestonesCompleted: 1,
      feeBps: 50,
    });
    expect(m2.tranche).toBe(33_333_333n);
    expect(m2.isFinalMilestone).toBe(false);

    const m3 = calculateTranche({
      totalAmount: 100_000_000n,
      releasedAmount: m2.nextReleasedAmount,
      milestonesTotal: 3,
      milestonesCompleted: 2,
      feeBps: 50,
    });
    expect(m3.isFinalMilestone).toBe(true);
    expect(m3.tranche).toBe(33_333_334n);
    expect(m3.remainingAmount).toBe(0n);
    expect(m3.nextReleasedAmount).toBe(100_000_000n);
    expect(m3.fee + m3.beneficiaryPayout).toBe(m3.tranche);
  });

  it("throws when all milestones have already been released", () => {
    expect(() =>
      calculateTranche({
        totalAmount: 50_000_000n,
        releasedAmount: 50_000_000n,
        milestonesTotal: 2,
        milestonesCompleted: 2,
        feeBps: 50,
      }),
    ).toThrow(/already been completed/);
  });
});

describe("RWA Milestone Vault — script & address derivation from bundledBlueprint", () => {
  it.runIf(bundled)("loads both RWA validators from bundledBlueprint", () => {
    const validators = getBundledRwaVaultValidators();
    expect(validators.milestoneVault.length).toBeGreaterThan(0);
    expect(validators.sharePolicy.length).toBeGreaterThan(0);
  });

  it.runIf(bundled)(
    "derives deterministic Preprod script address, script hash and share policy ID",
    () => {
      const settings = makeSettingsRef(0);
      const scripts = getRwaVaultScripts({
        settings,
        networkId: 0,
        seedUtxo: SEED_UTXO,
      });

      expect(scripts.vaultScriptHash).toMatch(/^[0-9a-f]{56}$/);
      expect(scripts.vaultAddress.startsWith("addr_test1")).toBe(true);
      expect(scripts.sharePolicyId).toMatch(/^[0-9a-f]{56}$/);
      expect(scripts.sharePolicyScript).toBeDefined();

      // Re-deriving with the same inputs produces identical hashes and addresses.
      const repeat = getRwaVaultScripts({
        settings,
        networkId: 0,
        seedUtxo: SEED_UTXO,
      });
      expect(repeat).toEqual(scripts);
    },
  );

  it.runIf(bundled)(
    "binds vault address to Settings instance and sharePolicyId to seed UTxO",
    () => {
      const a = getRwaVaultScripts({
        settings: makeSettingsRef(0),
        networkId: 0,
        seedUtxo: SEED_UTXO,
      });
      const b = getRwaVaultScripts({
        settings: makeSettingsRef(1),
        networkId: 0,
        seedUtxo: SEED_UTXO,
      });
      const c = getRwaVaultScripts({
        settings: makeSettingsRef(0),
        networkId: 0,
        seedUtxo: { ...SEED_UTXO, outputIndex: 1 },
      });

      expect(b.vaultAddress).not.toBe(a.vaultAddress);
      expect(b.sharePolicyId).not.toBe(a.sharePolicyId);
      expect(c.vaultAddress).toBe(a.vaultAddress);
      expect(c.sharePolicyId).not.toBe(a.sharePolicyId);
    },
  );
});
