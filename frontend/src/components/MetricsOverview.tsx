"use client";

import { useState } from "react";
import { Check, Copy, Layers, Lock, Percent, Shield, TrendingUp } from "lucide-react";
import {
  computeCollectedFeesLovelace,
  formatAda,
  formatLovelace,
  truncateHash,
} from "@/lib/plutus";
import type { ProviderConfig, VaultRecord } from "@/lib/types";

interface MetricsOverviewProps {
  vaults: VaultRecord[];
  config: ProviderConfig;
  liveUtxoCount: number;
  usingReferenceMode: boolean;
}

export function MetricsOverview({
  vaults,
  config,
  liveUtxoCount,
  usingReferenceMode,
}: MetricsOverviewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  let tvlLovelace = 0n;
  let releasedLovelace = 0n;
  let feesCollectedLovelace = 0n;
  let activeMilestonesRemaining = 0;
  let completedMilestones = 0;
  let totalMilestones = 0;

  for (const v of vaults) {
    if (v.status === "active" || v.status === "expired") {
      tvlLovelace += v.lockedLovelace;
      activeMilestonesRemaining += Math.max(0, v.datum.milestonesTotal - v.datum.milestonesCompleted);
    }
    releasedLovelace += v.datum.releasedAmount;
    feesCollectedLovelace += computeCollectedFeesLovelace(v.datum);
    completedMilestones += v.datum.milestonesCompleted;
    totalMilestones += v.datum.milestonesTotal;
  }

  function handleCopy(key: string, value: string) {
    if (!value) return;
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  return (
    <section className="space-y-3">
      {/* 4 Institutional KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="uppercase tracking-wider">TVL Bloqueado</span>
            <Lock className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-semibold text-slate-100">
              {formatAda(tvlLovelace, 2)}
            </span>
            <span className="font-mono-tabular text-xs font-medium text-sky-400">ADA</span>
          </div>
          <p className="font-mono-tabular mt-1 text-[11px] text-slate-500">
            {formatLovelace(tvlLovelace)} lovelace en custodia eUTxO
          </p>
        </div>

        <div className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="uppercase tracking-wider">Hitos Activos</span>
            <Layers className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-semibold text-slate-100">
              {activeMilestonesRemaining}
            </span>
            <span className="font-mono-tabular text-xs text-slate-400">
              pendientes · {completedMilestones}/{totalMilestones} liberados
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {vaults.length} bóvedas monitoreadas en protocolo
          </p>
        </div>

        <div className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="uppercase tracking-wider">Capital Liberado</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-semibold text-emerald-300">
              {formatAda(releasedLovelace, 2)}
            </span>
            <span className="font-mono-tabular text-xs font-medium text-emerald-400">ADA</span>
          </div>
          <p className="font-mono-tabular mt-1 text-[11px] text-slate-500">
            {formatLovelace(releasedLovelace)} lovelace ejecutados por hitos
          </p>
        </div>

        <div className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="uppercase tracking-wider">Comisiones Protocolo</span>
            <Percent className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-semibold text-slate-100">
              {formatAda(feesCollectedLovelace, 2)}
            </span>
            <span className="font-mono-tabular text-xs font-medium text-violet-300">ADA</span>
          </div>
          <p className="font-mono-tabular mt-1 text-[11px] text-slate-500">
            Tasa base 0.50% (50 bps) → Tesorería on-chain
          </p>
        </div>
      </div>

      {/* Contract Parameters & Circuit Breaker Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1C2638] bg-[#0F1623]/70 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 text-emerald-400" />
            <span className="text-slate-400">Settings Circuit Breaker:</span>
            <span className="font-mono-tabular rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
              pause_protocol = false
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Vault Script:</span>
            <span className="font-mono-tabular text-slate-200">
              {config.vaultScriptAddress
                ? truncateHash(config.vaultScriptAddress, 14, 8)
                : "Sin configurar (.env / Modal)"}
            </span>
            {config.vaultScriptAddress && (
              <button
                type="button"
                onClick={() => handleCopy("script", config.vaultScriptAddress)}
                className="text-slate-500 hover:text-slate-200"
                title="Copiar Vault Script Address"
              >
                {copiedKey === "script" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Share Policy ID:</span>
            <span className="font-mono-tabular text-slate-200">
              {config.sharePolicyId
                ? truncateHash(config.sharePolicyId, 12, 8)
                : "Sin configurar"}
            </span>
            {config.sharePolicyId && (
              <button
                type="button"
                onClick={() => handleCopy("policy", config.sharePolicyId)}
                className="text-slate-500 hover:text-slate-200"
                title="Copiar Share Policy ID"
              >
                {copiedKey === "policy" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        <div className="font-mono-tabular text-[11px]">
          {usingReferenceMode ? (
            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-300">
              MODO INSPECCIÓN · {liveUtxoCount} UTxOs en script
            </span>
          ) : (
            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
              LIVE PREPROD · {liveUtxoCount} UTxOs indexados
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
