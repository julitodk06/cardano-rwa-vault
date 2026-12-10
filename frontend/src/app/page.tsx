"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FilePlus2, Layers, ShieldCheck } from "lucide-react";
import { MetricsOverview } from "@/components/MetricsOverview";
import { MilestoneOperations } from "@/components/MilestoneOperations";
import { ProviderModal } from "@/components/ProviderModal";
import { SolvencyAuditPanel } from "@/components/SolvencyAuditPanel";
import { TopBar } from "@/components/TopBar";
import { VaultIssuerForm } from "@/components/VaultIssuerForm";
import { connectCip30Wallet, detectCip30Wallets } from "@/lib/cip30";
import { calculateTranche } from "@/lib/plutus";
import {
  clearStoredProviderConfig,
  fetchPreprodSettingsStatus,
  fetchPreprodTip,
  fetchPreprodVaultUtxos,
  getEnvDefaultProviderConfig,
  loadStoredProviderConfig,
  saveProviderConfig,
  type PreprodSettingsStatus,
} from "@/lib/provider";
import { buildReferenceVaults } from "@/lib/reference-vaults";
import type {
  DetectedWallet,
  NetworkTip,
  ProviderConfig,
  SupportedWalletKey,
  VaultRecord,
  VaultRedeemer,
  WalletSession,
} from "@/lib/types";

type ActiveTab = "operations" | "audit" | "issue";

export default function HomePage() {
  const [config, setConfig] = useState<ProviderConfig>(() => getEnvDefaultProviderConfig());
  const [providerModalOpen, setProviderModalOpen] = useState(false);

  const [tip, setTip] = useState<NetworkTip | null>(null);
  const [tipError, setTipError] = useState<string | null>(null);
  const [loadingTip, setLoadingTip] = useState(false);

  const [liveVaults, setLiveVaults] = useState<VaultRecord[]>([]);
  const [loadingUtxos, setLoadingUtxos] = useState(false);
  const [utxoError, setUtxoError] = useState<string | null>(null);
  const [settingsStatus, setSettingsStatus] = useState<PreprodSettingsStatus | null>(null);

  const [referenceVaults, setReferenceVaults] = useState<VaultRecord[]>(() =>
    buildReferenceVaults("", "")
  );
  const [sessionVaults, setSessionVaults] = useState<VaultRecord[]>([]);

  const [detectedWallets, setDetectedWallets] = useState<DetectedWallet[]>([]);
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [connectingWallet, setConnectingWallet] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>("operations");

  // Load persisted provider config & detect CIP-30 browser extensions on mount
  useEffect(() => {
    const stored = loadStoredProviderConfig();
    setConfig(stored);
    setReferenceVaults(buildReferenceVaults(stored.vaultScriptAddress, stored.sharePolicyId));
    setDetectedWallets(detectCip30Wallets());
  }, []);

  const syncPreprod = useCallback(async (activeConfig: ProviderConfig) => {
    setLoadingTip(true);
    setTipError(null);
    try {
      const nextTip = await fetchPreprodTip(activeConfig);
      setTip(nextTip);
    } catch (err) {
      setTip(null);
      setTipError(err instanceof Error ? err.message : "No se pudo consultar Preprod.");
    } finally {
      setLoadingTip(false);
    }

    if (!activeConfig.vaultScriptAddress.trim()) {
      setLiveVaults([]);
      setUtxoError(null);
      return;
    }

    setLoadingUtxos(true);
    setUtxoError(null);
    try {
      const [utxos, nextSettings] = await Promise.all([
        fetchPreprodVaultUtxos(activeConfig),
        fetchPreprodSettingsStatus(activeConfig),
      ]);
      setLiveVaults(utxos);
      setSettingsStatus(nextSettings);
    } catch (err) {
      setLiveVaults([]);
      setUtxoError(err instanceof Error ? err.message : "Error consultando UTxOs del script.");
      const fallbackSettings = await fetchPreprodSettingsStatus(activeConfig);
      setSettingsStatus(fallbackSettings);
    } finally {
      setLoadingUtxos(false);
    }
  }, []);

  useEffect(() => {
    syncPreprod(config);
  }, [config, syncPreprod]);

  const usingReferenceMode = liveVaults.length === 0;

  const displayedVaults = useMemo(() => {
    if (liveVaults.length > 0) {
      return [...sessionVaults, ...liveVaults];
    }
    return [...sessionVaults, ...referenceVaults];
  }, [liveVaults, referenceVaults, sessionVaults]);

  async function handleConnectWallet(key: SupportedWalletKey) {
    setConnectingWallet(true);
    setWalletError(null);
    try {
      const session = await connectCip30Wallet(key);
      setWallet(session);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Error al conectar wallet CIP-30.");
    } finally {
      setConnectingWallet(false);
    }
  }

  function handleSaveProvider(next: ProviderConfig) {
    saveProviderConfig(next);
    setConfig(next);
    setReferenceVaults(buildReferenceVaults(next.vaultScriptAddress, next.sharePolicyId));
  }

  function handleResetProvider() {
    const envDefault = clearStoredProviderConfig();
    setConfig(envDefault);
    setReferenceVaults(
      buildReferenceVaults(envDefault.vaultScriptAddress, envDefault.sharePolicyId)
    );
  }

  function handleCreateVault(newVault: VaultRecord) {
    setSessionVaults((prev) => [newVault, ...prev]);
    setActiveTab("operations");
  }

  function applyVaultTransition(list: VaultRecord[], vaultId: string, redeemer: VaultRedeemer): VaultRecord[] {
    return list.map((v) => {
      if (v.id !== vaultId) return v;

      if (redeemer.kind === "ReleaseMilestone") {
        const tranche = calculateTranche(v.datum);
        const nextCompleted = Math.min(v.datum.milestonesTotal, v.datum.milestonesCompleted + 1);
        const nextReleased = v.datum.releasedAmount + tranche.trancheLovelace;
        const nextLocked = tranche.remainingLockedLovelace;
        return {
          ...v,
          lockedLovelace: nextLocked,
          status: nextCompleted >= v.datum.milestonesTotal ? "completed" : v.status,
          datum: {
            ...v.datum,
            milestonesCompleted: nextCompleted,
            releasedAmount: nextReleased,
          },
        };
      }

      if (redeemer.kind === "RefundExpired") {
        return {
          ...v,
          lockedLovelace: 0n,
          status: "refunded",
        };
      }

      return {
        ...v,
        lockedLovelace: 0n,
        status: "cancelled",
      };
    });
  }

  function handleExecuteAction(vaultId: string, redeemer: VaultRedeemer) {
    setSessionVaults((prev) => applyVaultTransition(prev, vaultId, redeemer));
    setReferenceVaults((prev) => applyVaultTransition(prev, vaultId, redeemer));
    setLiveVaults((prev) => applyVaultTransition(prev, vaultId, redeemer));
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#090D16] text-slate-100">
      <TopBar
        config={config}
        tip={tip}
        tipError={tipError}
        loadingTip={loadingTip}
        onRefreshChain={() => syncPreprod(config)}
        onOpenProviderModal={() => setProviderModalOpen(true)}
        detectedWallets={detectedWallets}
        wallet={wallet}
        walletError={walletError}
        connectingWallet={connectingWallet}
        onConnectWallet={handleConnectWallet}
        onDisconnectWallet={() => setWallet(null)}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 px-4 py-6 sm:px-6">
        {/* Module 1: Protocol Metrics */}
        <MetricsOverview
          vaults={displayedVaults}
          config={config}
          liveUtxoCount={liveVaults.length}
          usingReferenceMode={usingReferenceMode}
        />

        {/* Module Switcher */}
        <div className="flex items-center gap-2 border-b border-[#1C2638] pb-3">
          <button
            type="button"
            onClick={() => setActiveTab("operations")}
            className={`flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold uppercase tracking-wider transition ${
              activeTab === "operations"
                ? "border border-sky-500/40 bg-sky-500/15 text-sky-200"
                : "border border-transparent text-slate-400 hover:bg-[#0F1623] hover:text-slate-200"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Operación de Hitos ({displayedVaults.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold uppercase tracking-wider transition ${
              activeTab === "audit"
                ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                : "border border-transparent text-slate-400 hover:bg-[#0F1623] hover:text-slate-200"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Auditoría y Solvencia Live
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("issue")}
            className={`flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold uppercase tracking-wider transition ${
              activeTab === "issue"
                ? "border border-sky-500/40 bg-sky-500/15 text-sky-200"
                : "border border-transparent text-slate-400 hover:bg-[#0F1623] hover:text-slate-200"
            }`}
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Emisión de Bóveda RWA
          </button>
        </div>

        {/* Module 2, Module 3 & Live Audit Panel */}
        {activeTab === "operations" ? (
          <MilestoneOperations
            vaults={displayedVaults}
            loadingUtxos={loadingUtxos}
            utxoError={utxoError}
            wallet={wallet}
            onRefreshUtxos={() => syncPreprod(config)}
            onExecuteAction={handleExecuteAction}
          />
        ) : activeTab === "audit" ? (
          <SolvencyAuditPanel
            config={config}
            liveVaults={liveVaults}
            settingsStatus={settingsStatus}
            loadingAudit={loadingUtxos || loadingTip}
            onRefreshAudit={() => syncPreprod(config)}
          />
        ) : (
          <VaultIssuerForm
            config={config}
            wallet={wallet}
            onCreateVault={handleCreateVault}
          />
        )}
      </main>

      <footer className="border-t border-[#1C2638] bg-[#090D16] py-3 text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <span>Cardano RWA Milestone Vault · Plutus V3 + contracts-library</span>
          <span className="font-mono-tabular">
            Red: Preprod (Network ID 0) · Comisión base: 50 bps (0.50%)
          </span>
        </div>
      </footer>

      <ProviderModal
        open={providerModalOpen}
        config={config}
        onClose={() => setProviderModalOpen(false)}
        onSave={handleSaveProvider}
        onResetEnv={handleResetProvider}
      />
    </div>
  );
}
