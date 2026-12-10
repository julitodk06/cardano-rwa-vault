"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import {
  buildContinuingDatum,
  calculateTranche,
  encodeVaultDatumJson,
  encodeVaultRedeemerJson,
  formatAda,
  formatLovelace,
  truncateHash,
  utf8ToHex,
} from "@/lib/plutus";
import type { VaultRecord, VaultRedeemer, WalletSession } from "@/lib/types";

interface MilestoneOperationsProps {
  vaults: VaultRecord[];
  loadingUtxos: boolean;
  utxoError: string | null;
  wallet: WalletSession | null;
  onRefreshUtxos: () => void;
  onExecuteAction: (vaultId: string, redeemer: VaultRedeemer) => void;
}

type FilterKind = "all" | "active" | "expired" | "closed";

export function MilestoneOperations({
  vaults,
  loadingUtxos,
  utxoError,
  wallet,
  onRefreshUtxos,
  onExecuteAction,
}: MilestoneOperationsProps) {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [pendingAction, setPendingAction] = useState<{
    vault: VaultRecord;
    redeemer: VaultRedeemer;
  } | null>(null);
  const [executing, setExecuting] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);

  const filteredVaults = useMemo(() => {
    return vaults.filter((v) => {
      if (filter === "all") return true;
      if (filter === "active") return v.status === "active";
      if (filter === "expired") return v.status === "expired";
      return v.status === "completed" || v.status === "refunded" || v.status === "cancelled";
    });
  }, [vaults, filter]);

  async function confirmExecution() {
    if (!pendingAction) return;
    setExecuting(true);
    setExecError(null);

    try {
      const { vault, redeemer } = pendingAction;
      if (wallet && wallet.networkId === 0 && wallet.api.signData) {
        const tag =
          redeemer.kind === "ReleaseMilestone"
            ? `RELEASE:${vault.assetCode}:M${redeemer.milestoneIndex}`
            : `${redeemer.kind.toUpperCase()}:${vault.assetCode}`;
        await wallet.api.signData(wallet.changeAddressHex, utf8ToHex(tag));
      }
      onExecuteAction(vault.id, redeemer);
      setPendingAction(null);
    } catch (err) {
      setExecError(err instanceof Error ? err.message : "Operación rechazada por la wallet CIP-30.");
    } finally {
      setExecuting(false);
    }
  }

  return (
    <section className="space-y-4">
      {/* Header & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: `Todas (${vaults.length})` },
              {
                id: "active",
                label: `Activas (${vaults.filter((v) => v.status === "active").length})`,
              },
              {
                id: "expired",
                label: `Vencidas (${vaults.filter((v) => v.status === "expired").length})`,
              },
              {
                id: "closed",
                label: `Cerradas (${
                  vaults.filter(
                    (v) =>
                      v.status === "completed" ||
                      v.status === "refunded" ||
                      v.status === "cancelled"
                  ).length
                })`,
              },
            ] as Array<{ id: FilterKind; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition ${
                filter === tab.id
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                  : "border-[#1C2638] bg-[#0F1623] text-slate-400 hover:border-[#28364F] hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onRefreshUtxos}
          disabled={loadingUtxos}
          className="flex items-center gap-1.5 rounded-md border border-[#243047] bg-[#0F1623] px-3 py-1.5 text-xs text-slate-200 transition hover:border-sky-500/40 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingUtxos ? "animate-spin" : ""}`} />
          Sincronizar UTxOs Preprod
        </button>
      </div>

      {utxoError && (
        <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{utxoError} — Mostrando bóvedas de referencia en modo inspección.</span>
        </div>
      )}

      {/* Vault Cards */}
      <div className="grid grid-cols-1 gap-4">
        {filteredVaults.map((vault) => {
          const tranche = calculateTranche(vault.datum);
          const progressPct =
            vault.datum.milestonesTotal > 0
              ? Math.round((vault.datum.milestonesCompleted / vault.datum.milestonesTotal) * 100)
              : 0;
          const isExpired = BigInt(Date.now()) > vault.datum.deadline;
          const isClosed =
            vault.status === "completed" ||
            vault.status === "refunded" ||
            vault.status === "cancelled";
          const deadlineDate = new Date(Number(vault.datum.deadline));

          return (
            <article
              key={vault.id}
              className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-5 transition hover:border-[#28364F]"
            >
              {/* Top Row: Identity + Status */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1C2638] pb-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-100 sm:text-base">
                      {vault.projectName}
                    </h3>
                    <span className="font-mono-tabular rounded border border-[#28364F] bg-[#090D16] px-1.5 py-0.5 text-[10px] text-sky-300">
                      {vault.assetCode}
                    </span>
                    <span
                      className={`font-mono-tabular rounded px-1.5 py-0.5 text-[10px] uppercase ${
                        vault.source === "preprod-utxo"
                          ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : vault.source === "session-draft"
                            ? "border border-sky-500/30 bg-sky-500/10 text-sky-300"
                            : "border border-slate-700 bg-slate-800/60 text-slate-400"
                      }`}
                    >
                      {vault.source === "preprod-utxo"
                        ? "PREPROD UTXO"
                        : vault.source === "session-draft"
                          ? "EMITIDA EN SESIÓN"
                          : "REFERENCIA PREPROD"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {vault.sector} · {vault.location} · UTxO{" "}
                    <span className="font-mono-tabular text-slate-300">
                      {truncateHash(vault.utxoRef, 14, 6)}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <StatusBadge status={vault.status} />
                  {vault.source === "preprod-utxo" && vault.lastTxHash && (
                    <a
                      href={`https://preprod.cardanoscan.io/transaction/${vault.lastTxHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 rounded border border-[#243047] px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/40 hover:text-sky-300"
                    >
                      Cardanoscan
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              {/* Financial Grid */}
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Capital Total
                  </div>
                  <div className="font-mono-tabular mt-1 text-sm font-semibold text-slate-100">
                    {formatAda(vault.datum.totalAmount, 2)} ADA
                  </div>
                  <div className="font-mono-tabular text-[10px] text-slate-500">
                    {vault.shareSupply.toLocaleString()} shares
                  </div>
                </div>

                <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Saldo Bloqueado
                  </div>
                  <div className="font-mono-tabular mt-1 text-sm font-semibold text-sky-300">
                    {formatAda(vault.lockedLovelace, 2)} ADA
                  </div>
                  <div className="font-mono-tabular text-[10px] text-slate-500">
                    Liberado: {formatAda(vault.datum.releasedAmount, 2)} ADA
                  </div>
                </div>

                <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Próximo Tramo (#{Math.min(vault.datum.milestonesCompleted + 1, vault.datum.milestonesTotal)})
                  </div>
                  <div className="font-mono-tabular mt-1 text-sm font-semibold text-emerald-300">
                    {isClosed ? "0.00 ADA" : `${formatAda(tranche.beneficiaryPayoutLovelace, 2)} ADA`}
                  </div>
                  <div className="font-mono-tabular text-[10px] text-slate-500">
                    Fee ({vault.datum.feeBps} bps): {isClosed ? "0.00" : formatAda(tranche.feeLovelace, 2)} ADA
                  </div>
                </div>

                <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Vencimiento (Deadline)
                  </div>
                  <div className="font-mono-tabular mt-1 text-xs font-medium text-slate-200">
                    {deadlineDate.toISOString().slice(0, 10)} UTC
                  </div>
                  <div
                    className={`mt-1 flex items-center gap-1 text-[10px] ${
                      isExpired ? "text-amber-400" : "text-slate-500"
                    }`}
                  >
                    <Clock className="h-3 w-3" />
                    {isExpired ? "Expirada (habilita RefundExpired)" : "Vigente"}
                  </div>
                </div>
              </div>

              {/* On-chain Milestone Progress Bar */}
              <div className="mt-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    Progreso On-Chain:{" "}
                    <strong className="font-mono-tabular text-slate-100">
                      {vault.datum.milestonesCompleted} / {vault.datum.milestonesTotal} hitos
                    </strong>
                  </span>
                  <span className="font-mono-tabular text-slate-300">{progressPct}%</span>
                </div>
                <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${vault.datum.milestonesTotal}, minmax(0, 1fr))` }}>
                  {Array.from({ length: vault.datum.milestonesTotal }, (_, idx) => {
                    const completed = idx < vault.datum.milestonesCompleted;
                    const isNext = idx === vault.datum.milestonesCompleted && !isClosed;
                    return (
                      <div
                        key={idx}
                        className={`h-2 rounded-sm transition ${
                          completed
                            ? "bg-emerald-500"
                            : isNext
                              ? "bg-sky-500/45"
                              : "bg-[#1C2638]"
                        }`}
                        title={`Hito #${idx + 1}: ${completed ? "Liberado" : isNext ? "Siguiente" : "Pendiente"}`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Footer: VKHs + Actions */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#1C2638] pt-3.5">
                <div className="font-mono-tabular flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                  <span>
                    Creator: <strong className="text-slate-300">{truncateHash(vault.datum.creator, 8, 6)}</strong>
                  </span>
                  <span>
                    Beneficiary:{" "}
                    <strong className="text-slate-300">{truncateHash(vault.datum.beneficiary, 8, 6)}</strong>
                  </span>
                  <span>
                    Treasury: <strong className="text-slate-300">{truncateHash(vault.datum.treasury, 8, 6)}</strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isClosed || vault.datum.milestonesCompleted >= vault.datum.milestonesTotal}
                    onClick={() =>
                      setPendingAction({
                        vault,
                        redeemer: {
                          kind: "ReleaseMilestone",
                          milestoneIndex: vault.datum.milestonesCompleted + 1,
                        },
                      })
                    }
                    className="flex items-center gap-1.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <Send className="h-3.5 w-3.5" />
                    ReleaseMilestone (#{Math.min(vault.datum.milestonesCompleted + 1, vault.datum.milestonesTotal)})
                  </button>

                  <button
                    type="button"
                    disabled={isClosed || !isExpired}
                    onClick={() =>
                      setPendingAction({
                        vault,
                        redeemer: { kind: "RefundExpired" },
                      })
                    }
                    className="flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    RefundExpired
                  </button>

                  <button
                    type="button"
                    disabled={isClosed}
                    onClick={() =>
                      setPendingAction({
                        vault,
                        redeemer: { kind: "CancelByMutualConsent" },
                      })
                    }
                    className="flex items-center gap-1.5 rounded-md border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    CancelByMutualConsent
                  </button>
                </div>
              </div>
            </article>
          );
        })}

        {filteredVaults.length === 0 && (
          <div className="rounded-lg border border-dashed border-[#243047] bg-[#0F1623]/50 p-10 text-center text-xs text-slate-400">
            No hay bóvedas en esta categoría.
          </div>
        )}
      </div>

      {/* Plutus V3 Redeemer & State Transition Modal */}
      {pendingAction && (
        <ActionExecutionModal
          vault={pendingAction.vault}
          redeemer={pendingAction.redeemer}
          wallet={wallet}
          executing={executing}
          error={execError}
          onClose={() => {
            setPendingAction(null);
            setExecError(null);
          }}
          onConfirm={confirmExecution}
        />
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: VaultRecord["status"] }) {
  const styles: Record<VaultRecord["status"], string> = {
    active: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    completed: "border-sky-500/30 bg-sky-500/10 text-sky-300",
    expired: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    refunded: "border-slate-600 bg-slate-800 text-slate-300",
    cancelled: "border-red-500/30 bg-red-500/10 text-red-300",
  };

  const labels: Record<VaultRecord["status"], string> = {
    active: "Activa",
    completed: "Completada",
    expired: "Vencida",
    refunded: "Reembolsada",
    cancelled: "Cancelada",
  };

  return (
    <span className={`font-mono-tabular rounded border px-2 py-0.5 text-[10px] uppercase ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

interface ActionExecutionModalProps {
  vault: VaultRecord;
  redeemer: VaultRedeemer;
  wallet: WalletSession | null;
  executing: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

function ActionExecutionModal({
  vault,
  redeemer,
  wallet,
  executing,
  error,
  onClose,
  onConfirm,
}: ActionExecutionModalProps) {
  const tranche = calculateTranche(vault.datum);
  const continuingDatum =
    redeemer.kind === "ReleaseMilestone" ? buildContinuingDatum(vault.datum) : null;
  const redeemerJson = JSON.stringify(encodeVaultRedeemerJson(redeemer), null, 2);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-lg border border-[#28364F] bg-[#0F1623] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1C2638] px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Inspección de Transacción Plutus V3 — {redeemer.kind}
            </h3>
            <p className="text-xs text-slate-400">
              {vault.projectName} ({vault.assetCode})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-[#1C2638] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Expected Outputs */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Salidas Exigidas por el Validador On-Chain
            </div>

            {redeemer.kind === "ReleaseMilestone" ? (
              <div className="space-y-2 rounded-md border border-[#1C2638] bg-[#090D16] p-3 font-mono-tabular">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">
                    Beneficiary ({truncateHash(vault.datum.beneficiary, 8, 6)})
                  </span>
                  <span className="text-emerald-300">
                    +{formatAda(tranche.beneficiaryPayoutLovelace, 4)} ADA (
                    {formatLovelace(tranche.beneficiaryPayoutLovelace)} lovelace)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">
                    Treasury ({truncateHash(vault.datum.treasury, 8, 6)})
                  </span>
                  <span className="text-violet-300">
                    +{formatAda(tranche.feeLovelace, 4)} ADA ({vault.datum.feeBps} bps)
                  </span>
                </div>
                {continuingDatum ? (
                  <div className="flex items-center justify-between border-t border-[#1C2638] pt-2">
                    <span className="text-sky-300">Continuing Vault UTxO</span>
                    <span className="text-slate-200">
                      {formatAda(tranche.remainingLockedLovelace, 4)} ADA · Hito{" "}
                      {continuingDatum.milestonesCompleted}/{continuingDatum.milestonesTotal}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 border-t border-[#1C2638] pt-2 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Último hito: la bóveda se liquida y cierra completamente.
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 rounded-md border border-[#1C2638] bg-[#090D16] p-3 font-mono-tabular">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">
                    Retorno íntegro a Creator ({truncateHash(vault.datum.creator, 8, 6)})
                  </span>
                  <span className="text-amber-300">
                    +{formatAda(vault.lockedLovelace, 4)} ADA ({formatLovelace(vault.lockedLovelace)}{" "}
                    lovelace)
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  {redeemer.kind === "RefundExpired"
                    ? `Validez requerida: validity_range.lower_bound > ${vault.datum.deadline.toString()} ms`
                    : "Firmas requeridas: extra_signatories debe contener creator Y beneficiary."}
                </div>
              </div>
            )}
          </div>

          {/* Redeemer JSON */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                VaultRedeemer (CIP-57)
              </div>
              <pre className="font-mono-tabular overflow-auto rounded-md border border-[#1C2638] bg-[#090D16] p-3 text-[11px] text-sky-200">
                {redeemerJson}
              </pre>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {continuingDatum ? "Continuing VaultDatum" : "Restricciones de Seguridad"}
              </div>
              {continuingDatum ? (
                <pre className="font-mono-tabular max-h-48 overflow-auto rounded-md border border-[#1C2638] bg-[#090D16] p-3 text-[11px] text-emerald-200">
                  {JSON.stringify(encodeVaultDatumJson(continuingDatum), null, 2)}
                </pre>
              ) : (
                <ul className="space-y-1.5 rounded-md border border-[#1C2638] bg-[#090D16] p-3 text-[11px] text-slate-300">
                  <li>• Protección anti doble satisfacción (1 input de script).</li>
                  <li>• Verificación de firmas vía contracts-library/authorization.</li>
                  {redeemer.kind === "ReleaseMilestone" && (
                    <li>• Lectura de Settings UTxO (!settings.pause_protocol).</li>
                  )}
                </ul>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-red-500/30 bg-red-950/30 px-3 py-2 text-red-200">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#1C2638] px-5 py-3">
          <span className="text-[11px] text-slate-400">
            {wallet
              ? `Firmante CIP-30: ${wallet.walletLabel} (Preprod)`
              : "Sin wallet CIP-30: ejecuta transición en modo inspección local"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#243047] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#141D2E]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={executing}
              className="flex items-center gap-1.5 rounded-md bg-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              {executing ? "Firmando…" : `Ejecutar ${redeemer.kind}`}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
