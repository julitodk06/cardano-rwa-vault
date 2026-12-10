import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type Blueprint,
  getRwaVaultScripts,
  getRwaVaultValidators,
  LANGUAGE_VERSION,
  launchSettings,
  settingsRefFor,
  type SettingsDeployment,
} from "../off-chain/src/index.js";
import {
  BlockfrostProvider,
  KoiosProvider,
  MeshWallet,
  resolveScriptHash,
  serializePlutusScript,
} from "../off-chain/src/node.js";

/**
 * Deterministic Preprod deployment & derivation script for `cardano-rwa-vault`.
 *
 * Usage (from repo root or `off-chain/`):
 *   npx tsx scripts/deploy-preprod.ts [--dry-run]
 *
 * Environment variables (read from `.env`, `off-chain/.env.local`, or process.env):
 *   - BLOCKFROST_PROJECT_ID : Blockfrost Preprod project ID (e.g. `preprod...`)
 *   - KOIOS_URL             : Optional Koios Preprod base URL (defaults to https://preprod.koios.rest/api/v1)
 *   - KOIOS_TOKEN           : Optional Koios bearer token
 *   - MNEMONIC              : Optional 15/24-word mnemonic for funded Preprod wallet
 *   - SETTINGS_SEED_TX_HASH : Optional 64-char hex tx hash for deterministic Settings derivation
 *   - SETTINGS_SEED_INDEX   : Optional output index (default 0)
 *   - SETTINGS_AUTH_VKH     : Optional 56-char hex auth key hash
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, "..");
const BLUEPRINT_PATH = resolve(PROJECT_ROOT, "blueprint", "plutus.json");
const OUTPUT_PATH = resolve(PROJECT_ROOT, "scripts", "preprod-deployment.json");

const PREPROD_NETWORK_ID = 0 as const;
const DEFAULT_KOIOS_PREPROD_URL = "https://preprod.koios.rest/api/v1";

// Deterministic fallback seed parameters for offline / --dry-run derivation when
// no funded Preprod wallet has launched a live Settings UTxO yet.
const DETERMINISTIC_SEED_TX_HASH =
  "4d5257415641554c5450524550524f4453454544303030303030303030303031";
const DETERMINISTIC_SHARE_SEED_TX_HASH =
  "4d5257415641554c545348415245534545443030303030303030303030303031";
const DETERMINISTIC_AUTH_VKH =
  "5257415641554c54415554484b455930303030303030303030303030";

type PreprodDeploymentArtifact = {
  network: "preprod";
  networkId: 0;
  mode: "dry-run" | "on-chain";
  provider: string;
  generatedAt: string;
  settings: {
    policyId: string;
    tokenName: string;
    address: string;
    deployment: SettingsDeployment;
    launchTxHash?: string;
  };
  validators: {
    rwa_milestone_vault: {
      title: string;
      baseScriptHash: string;
      parameterisedScriptHash: string;
      scriptAddress: string;
    };
    vault_share_policy: {
      title: string;
      baseScriptHash: string;
      referenceSeedUtxo: { txHash: string; outputIndex: number };
      policyId: string;
    };
  };
};

function loadEnvironment(): void {
  const candidates = [
    resolve(PROJECT_ROOT, ".env"),
    resolve(PROJECT_ROOT, "off-chain", ".env.local"),
    resolve(PROJECT_ROOT, "off-chain", ".env"),
  ];
  for (const envFile of candidates) {
    if (!existsSync(envFile)) continue;
    for (const line of readFileSync(envFile, "utf-8").split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (!match) continue;
      const [, key, rawVal] = match;
      if (process.env[key] === undefined) {
        process.env[key] = rawVal.trim().replace(/^["']|["']$/g, "");
      }
    }
  }
}

function createPreprodProvider(): {
  kind: "blockfrost" | "koios";
  label: string;
  provider: BlockfrostProvider | KoiosProvider;
} {
  const blockfrostKey = (process.env.BLOCKFROST_PROJECT_ID ?? "").trim();
  if (blockfrostKey) {
    return {
      kind: "blockfrost",
      label: "Blockfrost (Preprod)",
      provider: new BlockfrostProvider(blockfrostKey),
    };
  }
  const koiosUrl = (process.env.KOIOS_URL ?? DEFAULT_KOIOS_PREPROD_URL).trim();
  const koiosToken = (process.env.KOIOS_TOKEN ?? "").trim();
  return {
    kind: "koios",
    label: `Koios (${koiosUrl})`,
    provider: koiosToken
      ? new KoiosProvider("preprod", koiosToken)
      : new KoiosProvider("preprod"),
  };
}

async function main(): Promise<void> {
  loadEnvironment();
  const dryRunFlag = process.argv.includes("--dry-run");

  if (!existsSync(BLUEPRINT_PATH)) {
    throw new Error(
      `Blueprint not found at ${BLUEPRINT_PATH}. Run "just build-on-chain" first.`,
    );
  }
  const blueprint = JSON.parse(readFileSync(BLUEPRINT_PATH, "utf-8")) as Blueprint;
  const validators = getRwaVaultValidators(blueprint);

  const findBlueprintHash = (suffix: string): string => {
    const entry = blueprint.validators.find(
      (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
    );
    if (entry && typeof entry.hash === "string") return entry.hash;
    return resolveScriptHash(validators.milestoneVault, LANGUAGE_VERSION);
  };
  const baseVaultHash = findBlueprintHash("rwa_milestone_vault.spend");
  const baseShareHash = findBlueprintHash("vault_share_policy.mint");

  const providerInfo = createPreprodProvider();
  const mnemonicRaw = (process.env.MNEMONIC ?? "").trim();

  let mode: "dry-run" | "on-chain" = "dry-run";
  let launchTxHash: string | undefined;
  let settingsDeployment: SettingsDeployment = {
    seedUtxo: {
      txHash: (process.env.SETTINGS_SEED_TX_HASH ?? DETERMINISTIC_SEED_TX_HASH).trim(),
      outputIndex: Number(process.env.SETTINGS_SEED_INDEX ?? "0"),
    },
    authKeyHash: (process.env.SETTINGS_AUTH_VKH ?? DETERMINISTIC_AUTH_VKH).trim(),
    applyDelay: 0,
  };

  if (!dryRunFlag && mnemonicRaw) {
    const words = mnemonicRaw.split(/\s+/);
    const wallet = new MeshWallet({
      networkId: PREPROD_NETWORK_ID,
      fetcher: providerInfo.provider,
      submitter: providerInfo.provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const changeAddress = await wallet.getChangeAddress();
    const utxos = await providerInfo.provider.fetchAddressUTxOs(changeAddress);

    if (utxos.length > 0) {
      console.log(`Funded Preprod wallet detected (${changeAddress}, ${utxos.length} UTxO(s)).`);
      console.log("Launching contracts-library Settings UTxO on Preprod ...");
      const { built, deployment } = await launchSettings({
        provider: providerInfo.provider,
        wallet,
        network: "preprod",
        applyDelay: 0,
        paused: false,
      });
      await built.sign();
      await built.submit();
      launchTxHash = built.txHash;
      settingsDeployment = deployment;
      mode = "on-chain";
      console.log(`Settings UTxO published on Preprod: txHash=${launchTxHash}`);
    } else {
      console.log(
        `Wallet ${changeAddress} has 0 UTxOs on Preprod — falling back to deterministic dry-run derivation.`,
      );
    }
  } else {
    console.log(
      dryRunFlag
        ? "Running in --dry-run mode (deterministic Preprod derivation)."
        : "No MNEMONIC provided — running deterministic Preprod derivation (--dry-run).",
    );
  }

  const settingsRef = settingsRefFor(settingsDeployment, PREPROD_NETWORK_ID);
  const referenceShareSeed = {
    txHash: launchTxHash ?? DETERMINISTIC_SHARE_SEED_TX_HASH,
    outputIndex: 0,
  };

  const derived = getRwaVaultScripts({
    settings: settingsRef,
    networkId: PREPROD_NETWORK_ID,
    seedUtxo: referenceShareSeed,
    blueprint,
  });

  // Sanity-check Preprod bech32 prefix.
  const baseVaultAddress = serializePlutusScript(
    { code: validators.milestoneVault, version: LANGUAGE_VERSION },
    undefined,
    PREPROD_NETWORK_ID,
  ).address;
  if (!derived.vaultAddress.startsWith("addr_test1") || !baseVaultAddress.startsWith("addr_test1")) {
    throw new Error("Derived Preprod script address does not start with addr_test1");
  }

  const artifact: PreprodDeploymentArtifact = {
    network: "preprod",
    networkId: PREPROD_NETWORK_ID,
    mode,
    provider: providerInfo.label,
    generatedAt: new Date().toISOString(),
    settings: {
      policyId: settingsRef.policyId,
      tokenName: settingsRef.tokenName,
      address: settingsRef.address,
      deployment: settingsDeployment,
      ...(launchTxHash ? { launchTxHash } : {}),
    },
    validators: {
      rwa_milestone_vault: {
        title: "rwa_milestone_vault.rwa_milestone_vault.spend",
        baseScriptHash: baseVaultHash,
        parameterisedScriptHash: derived.vaultScriptHash,
        scriptAddress: derived.vaultAddress,
      },
      vault_share_policy: {
        title: "vault_share_policy.vault_share_policy.mint",
        baseScriptHash: baseShareHash,
        referenceSeedUtxo: referenceShareSeed,
        policyId: derived.sharePolicyId!,
      },
    },
  };

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(artifact, null, 2)}\n`, "utf-8");

  console.log("\n=== Cardano Preprod Deployment Artifact ===");
  console.log(`Mode:                      ${artifact.mode}`);
  console.log(`Provider:                  ${artifact.provider}`);
  console.log(`Settings Policy ID:        ${artifact.settings.policyId}`);
  console.log(`Settings Script Address:   ${artifact.settings.address}`);
  console.log(`Vault Script Hash (param): ${artifact.validators.rwa_milestone_vault.parameterisedScriptHash}`);
  console.log(`Vault Script Address:      ${artifact.validators.rwa_milestone_vault.scriptAddress}`);
  console.log(`Share Policy ID (ref):     ${artifact.validators.vault_share_policy.policyId}`);
  console.log(`Artifact written to:       ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
