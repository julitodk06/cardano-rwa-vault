import { utf8ToHex } from "./plutus";
import type { VaultRecord } from "./types";

const DAY_MS = 86_400_000n;

/**
 * Reference Preprod RWA vaults for inspection mode when the configured script address
 * does not yet hold live UTxOs on Preprod.
 */
export function buildReferenceVaults(scriptAddress: string, sharePolicyId: string): VaultRecord[] {
  const now = BigInt(Date.now());
  const fallbackScript =
    scriptAddress || "addr_test1wq0rwa7vault9preprod8milestone6script4placeholder0000000";
  const fallbackPolicy =
    sharePolicyId || "c4a8f19d7e2b6053a1d4f8c9b0e27461d5a3829f1c7e4b602a9d3e51";

  const treasuryVkh = "9a3f7c218d4b605e1a2c8f4d9e7b3105a6c2d8e4f1b7a903c5d2e4f6";

  return [
    {
      id: "ref-rpn-obra-01",
      projectName: "Residencia Puerto Norte — Obra Gruesa",
      assetCode: "RPN-OBRA-01",
      sector: "Desarrollo Inmobiliario",
      location: "Rosario, Santa Fe",
      utxoRef: "4f9c2e8a71d0b63e54a1f8c2d9074b3e6a1c8d5f2b4e7a903c1d6f8b4a2e019c#0",
      scriptAddress: fallbackScript,
      sharePolicyId: fallbackPolicy,
      shareAssetNameHex: utf8ToHex("RPN-OBRA-01"),
      shareSupply: 250_000n,
      lockedLovelace: 125_000_000_000n,
      datum: {
        creator: "1b4e9c7a2d6f8035a1e4c9b7d2f0836a5c1e9d4b7a2f6083c5e1a4d7",
        beneficiary: "6d2a8f4c9e1b7053d4a2f8c6e1b9073a5d2c8e4f1a7b9036c4d2e8f1",
        totalAmount: 250_000_000_000n,
        releasedAmount: 125_000_000_000n,
        milestonesTotal: 4,
        milestonesCompleted: 2,
        deadline: now + 90n * DAY_MS,
        feeBps: 50,
        treasury: treasuryVkh,
      },
      source: "reference",
      status: "active",
    },
    {
      id: "ref-psc-f2-02",
      projectName: "Parque Solar Cuyo Fase II",
      assetCode: "PSC-F2-02",
      sector: "Energía Solar Distribuida",
      location: "Iglesia, San Juan",
      utxoRef: "8a1d5f3c9b7e2046a8c1d5f9e3b7204a6c8e1d5f3b9a7024c6e8d1f5a3b9024e#1",
      scriptAddress: fallbackScript,
      sharePolicyId: fallbackPolicy,
      shareAssetNameHex: utf8ToHex("PSC-F2-02"),
      shareSupply: 480_000n,
      lockedLovelace: 240_000_000_000n,
      datum: {
        creator: "2c5f0d8b3e7a9146b2f5d0c8e3a1947b6d2f0e5c8b3a7194d6f2b5e8",
        beneficiary: "7e3b9a5d0f2c8164e5b3a9d7f2c0184b6e3d9f5a2b8c0147d5e3f9a2",
        totalAmount: 480_000_000_000n,
        releasedAmount: 240_000_000_000n,
        milestonesTotal: 6,
        milestonesCompleted: 3,
        deadline: now + 145n * DAY_MS,
        feeBps: 50,
        treasury: treasuryVkh,
      },
      source: "reference",
      status: "active",
    },
    {
      id: "ref-clz-nav-03",
      projectName: "Centro Logístico Zárate",
      assetCode: "CLZ-NAV-03",
      sector: "Infraestructura Logística",
      location: "Zárate, Buenos Aires",
      utxoRef: "b3e7c1a5d9f2048b6c3e7a1d5f9b2048c6e3a7d1f5b90248a6c3e7d1f5b9024a#0",
      scriptAddress: fallbackScript,
      sharePolicyId: fallbackPolicy,
      shareAssetNameHex: utf8ToHex("CLZ-NAV-03"),
      shareSupply: 180_000n,
      lockedLovelace: 120_000_000_000n,
      datum: {
        creator: "3d6a1e9c4f8b0257c3a6e1d9f4b2058c7e3a1f6d9c4b8205e7a3c6f9",
        beneficiary: "8f4c0b6e1a3d9275f6c4b0e8a3d1295c7f4e0a6b3c9d1258e6f4a0b3",
        totalAmount: 180_000_000_000n,
        releasedAmount: 60_000_000_000n,
        milestonesTotal: 3,
        milestonesCompleted: 1,
        deadline: now + 60n * DAY_MS,
        feeBps: 50,
        treasury: treasuryVkh,
      },
      source: "reference",
      status: "active",
    },
    {
      id: "ref-ail-sur-04",
      projectName: "Acueducto Industrial Luján — Tramo Sur",
      assetCode: "AIL-SUR-04",
      sector: "Infraestructura Hídrica",
      location: "Luján de Cuyo, Mendoza",
      utxoRef: "d7f2a4c8e1b5093d7a4f2c8e1b5093d7f2a4c8e1b5093d7a4f2c8e1b5093d7f2#2",
      scriptAddress: fallbackScript,
      sharePolicyId: fallbackPolicy,
      shareAssetNameHex: utf8ToHex("AIL-SUR-04"),
      shareSupply: 95_000n,
      lockedLovelace: 95_000_000_000n,
      datum: {
        creator: "4e7b2f0d5a9c1368d4b7f2e0a5c3169d8f4b2a7e0d5c9316f8b4d7a0",
        beneficiary: "9a5d1c7f2b4e0386a7d5c1f9b4e2306d8a5f1b7c4d0e2369f7a5b1c4",
        totalAmount: 95_000_000_000n,
        releasedAmount: 0n,
        milestonesTotal: 2,
        milestonesCompleted: 0,
        deadline: now - 5n * DAY_MS,
        feeBps: 50,
        treasury: treasuryVkh,
      },
      source: "reference",
      status: "expired",
    },
  ];
}
