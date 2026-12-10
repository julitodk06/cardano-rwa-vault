"use client";

import { useState, type ChangeEvent } from "react";
import {
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { formatAda, truncateHash } from "@/lib/plutus";
import {
  DEFAULT_PREPROD_SETTINGS_ADDRESS,
  DEFAULT_PREPROD_SETTINGS_POLICY_ID,
  DEFAULT_PREPROD_SHARE_POLICY_ID,
  DEFAULT_PREPROD_VAULT_SCRIPT_ADDRESS,
  PREPROD_VERIFIED_TXS,
  type PreprodSettingsStatus,
} from "@/lib/provider";
import type { ProviderConfig, VaultRecord } from "@/lib/types";

interface SolvencyAuditPanelProps {
  config: ProviderConfig;
  liveVaults: VaultRecord[];
  settingsStatus: PreprodSettingsStatus | null;
  loadingAudit: boolean;
  onRefreshAudit: () => void;
}

const CARDANOSCAN_TX_BASE = "https://preprod.cardanoscan.io/transaction/";
const CARDANOSCAN_ADDR_BASE = "https://preprod.cardanoscan.io/address/";

// Verified on-chain snapshot from confirmed Preprod ReleaseMilestone 1/4 tx
// used as resilient fallback when the public indexer is unreachable.
const FALLBACK_SOLVENCY = {
  totalLovelace: 1_000_000_000n,
  lockedLovelace: 750_000_000n,
  releasedGrossLovelace: 250_000_000n,
  releasedNetLovelace: 248_750_000n,
  feeCollectedLovelace: 1_250_000n,
  milestonesCompleted: 1,
  milestonesTotal: 4,
  feeBps: 50,
};

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function SolvencyAuditPanel({
  config,
  liveVaults,
  settingsStatus,
  loadingAudit,
  onRefreshAudit,
}: SolvencyAuditPanelProps) {
  // Local SHA-256 milestone evidence verifier state (100% client-side)
  const [evidenceText, setEvidenceText] = useState("");
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [selectedFileSize, setSelectedFileSize] = useState<number | null>(null);
  const [computedHash, setComputedHash] = useState<string>("");
  const [expectedHash, setExpectedHash] = useState<string>("");
  const [hashing, setHashing] = useState(false);
  const [hashError, setHashError] = useState<string | null>(null);

  const primaryLiveVault = liveVaults[0];
  const isLiveVault = Boolean(primaryLiveVault);

  const totalLovelace = primaryLiveVault
    ? primaryLiveVault.datum.totalAmount
    : FALLBACK_SOLVENCY.totalLovelace;
  const lockedLovelace = primaryLiveVault
    ? primaryLiveVault.lockedLovelace
    : FALLBACK_SOLVENCY.lockedLovelace;
  const releasedGrossLovelace = primaryLiveVault
    ? primaryLiveVault.datum.releasedAmount
    : FALLBACK_SOLVENCY.releasedGrossLovelace;
  const feeBps = primaryLiveVault ? primaryLiveVault.datum.feeBps : FALLBACK_SOLVENCY.feeBps;
  const feeCollectedLovelace = primaryLiveVault
    ? (releasedGrossLovelace * BigInt(feeBps)) / 10_000n
    : FALLBACK_SOLVENCY.feeCollectedLovelace;
  const releasedNetLovelace = releasedGrossLovelace - feeCollectedLovelace;
  const milestonesCompleted = primaryLiveVault
    ? primaryLiveVault.datum.milestonesCompleted
    : FALLBACK_SOLVENCY.milestonesCompleted;
  const milestonesTotal = primaryLiveVault
    ? primaryLiveVault.datum.milestonesTotal
    : FALLBACK_SOLVENCY.milestonesTotal;

  const progressPct =
    milestonesTotal > 0 ? Math.min(100, Math.round((milestonesCompleted / milestonesTotal) * 100)) : 0;

  const settingsPaused = settingsStatus?.paused ?? false;
  const settingsLive = settingsStatus?.source === "live";

  const vaultAddress = config.vaultScriptAddress || DEFAULT_PREPROD_VAULT_SCRIPT_ADDRESS;
  const sharePolicyId = config.sharePolicyId || DEFAULT_PREPROD_SHARE_POLICY_ID;
  const settingsAddress = settingsStatus?.settingsAddress || DEFAULT_PREPROD_SETTINGS_ADDRESS;
  const settingsPolicyId = settingsStatus?.settingsPolicyId || DEFAULT_PREPROD_SETTINGS_POLICY_ID;

  async function handleComputeTextHash(nextText: string) {
    setEvidenceText(nextText);
    setSelectedFileName(null);
    setSelectedFileSize(null);
    setHashError(null);
    if (!nextText) {
      setComputedHash("");
      return;
    }
    try {
      setHashing(true);
      const bytes = new TextEncoder().encode(nextText);
      const hex = await sha256Hex(bytes.buffer as ArrayBuffer);
      setComputedHash(hex);
    } catch (err) {
      setHashError(err instanceof Error ? err.message : "Error calculando SHA-256 en el navegador.");
    } finally {
      setHashing(false);
    }
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setHashError(null);
    setEvidenceText("");
    setSelectedFileName(file.name);
    setSelectedFileSize(file.size);
    try {
      setHashing(true);
      const buffer = await file.arrayBuffer();
      const hex = await sha256Hex(buffer);
      setComputedHash(hex);
    } catch (err) {
      setHashError(err instanceof Error ? err.message : "No se pudo leer el archivo localmente.");
      setComputedHash("");
    } finally {
      setHashing(false);
    }
  }

  const normalizedExpected = expectedHash.trim().toLowerCase();
  const hasComparison = computedHash.length === 64 && normalizedExpected.length > 0;
  const hashesMatch = hasComparison && computedHash === normalizedExpected;

  const verifiedTxs = [
    {
      step: "1",
      label: "Settings UTxO (contracts-library)",
      detail: "Publicación on-chain de gobernanza (pause_protocol = False)",
      hash: PREPROD_VERIFIED_TXS.settingsLaunch,
    },
    {
      step: "2",
      label: "MintVaultShares + CreateVault",
      detail: "1,000.00 tADA · 4 hitos · 50 bps · 1,000 participaciones PUERTO-NORTE-PREPROD-01",
      hash: PREPROD_VERIFIED_TXS.mintAndCreateVault,
    },
    {
      step: "3",
      label: "ReleaseMilestone (Hito 1/4)",
      detail: "250.00 tADA brutos → 248.75 netos + 1.25 fee · 750.00 tADA remanentes",
      hash: PREPROD_VERIFIED_TXS.releaseMilestone1,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Section 1: Live Preprod RWA Solvency & Settings Governance */}
      <section className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1C2638] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-100">
                Auditoría y Solvencia RWA en Vivo
              </h2>
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                Cardano Preprod · networkId = 0
              </span>
              <span
                className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                  isLiveVault && settingsLive
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                }`}
              >
                {isLiveVault && settingsLive ? "LECTURA LIVE ON-CHAIN" : "SNAPSHOT VERIFICADO (FALLBACK)"}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Verificación directa de solvencia de la bóveda y estado del circuito de pausa{" "}
              <span className="font-mono text-slate-300">Settings</span> vía{" "}
              <span className="font-mono uppercase text-sky-300">{config.provider}</span>.
            </p>
          </div>

          <button
            type="button"
            onClick={onRefreshAudit}
            disabled={loadingAudit}
            className="inline-flex items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingAudit ? "animate-spin" : ""}`} />
            {loadingAudit ? "Consultando Preprod..." : "Consultar Preprod en Vivo"}
          </button>
        </div>

        {/* Solvency KPI Grid */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
              <span>Estado Settings</span>
              {settingsPaused ? (
                <ShieldAlert className="h-4 w-4 text-rose-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              )}
            </div>
            <div
              className={`mt-1.5 font-mono text-lg font-bold ${
                settingsPaused ? "text-rose-300" : "text-emerald-300"
              }`}
            >
              {settingsPaused ? "PAUSADO (true)" : "OPERATIVO (false)"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              pause_protocol · {settingsLive ? "live UTxO" : "fallback verificado"}
            </div>
          </div>

          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Capital Bloqueado (UTxO)
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-sky-300">
              {formatAda(lockedLovelace)} tADA
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              de {formatAda(totalLovelace)} tADA · Hito {milestonesCompleted}/{milestonesTotal} ({progressPct}%)
            </div>
          </div>

          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Capital Liberado (Bruto / Neto)
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-emerald-300">
              {formatAda(releasedGrossLovelace)} tADA
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              Neto beneficiario: <span className="text-emerald-300">{formatAda(releasedNetLovelace)} tADA</span>
            </div>
          </div>

          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Comisión Protocolo ({feeBps} bps)
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-amber-300">
              {formatAda(feeCollectedLovelace)} tADA
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              0% comisión en RefundExpired / Cancel
            </div>
          </div>
        </div>

        {/* Solvency Progress Bar */}
        <div className="mt-4 rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">
              Progreso de Certificación de Obra ({milestonesCompleted} de {milestonesTotal} hitos)
            </span>
            <span className="font-mono text-slate-400">
              Liberado {formatAda(releasedGrossLovelace)} tADA · Custodia {formatAda(lockedLovelace)} tADA
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-sky-400 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {settingsStatus?.error && (
            <p className="mt-2 font-mono text-[11px] text-amber-300/90">
              Aviso de red: {settingsStatus.error}
            </p>
          )}
        </div>

        {/* Contract Addresses & Verified Transactions */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Contratos y Políticas Verificadas en Preprod
            </h3>
            <div className="mt-3 space-y-2.5 text-xs">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  rwa_milestone_vault.spend (Script Address)
                </div>
                <a
                  href={`${CARDANOSCAN_ADDR_BASE}${vaultAddress}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1.5 break-all font-mono text-[11px] text-sky-300 hover:underline"
                >
                  {vaultAddress}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  vault_share_policy (Live Share Policy ID)
                </div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-emerald-300">
                  {sharePolicyId}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Settings UTxO (contracts-library)
                </div>
                <a
                  href={`${CARDANOSCAN_ADDR_BASE}${settingsAddress}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1.5 break-all font-mono text-[11px] text-amber-300 hover:underline"
                >
                  {settingsAddress}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <div className="mt-0.5 break-all font-mono text-[10px] text-slate-400">
                  Policy: {settingsPolicyId}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Transacciones Confirmadas en Preprod
            </h3>
            <div className="mt-3 space-y-2.5">
              {verifiedTxs.map((tx) => (
                <div
                  key={tx.hash}
                  className="rounded border border-[#1C2638] bg-[#0F1623] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">
                      {tx.step}. {tx.label}
                    </span>
                    <a
                      href={`${CARDANOSCAN_TX_BASE}${tx.hash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-300 hover:underline"
                    >
                      {truncateHash(tx.hash, 10, 8)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{tx.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Local Client-Side SHA-256 Milestone Evidence Verifier */}
      <section className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1C2638] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Verificador Local de Evidencia de Hito (SHA-256)
              </h2>
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                100% Cliente · crypto.subtle
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Calcula el hash criptográfico <span className="font-mono text-slate-300">SHA-256</span> de un acta de obra, certificado técnico o texto de auditoría localmente en tu navegador (ningún archivo se envía a servidores externos) y compáralo contra un hash esperado.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Input Column */}
          <div className="space-y-3">
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                1. Cargar archivo / acta de avance (PDF, JSON, TXT, imagen)
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-dashed border-[#2A3954] bg-[#090D16] px-4 py-3 text-xs text-slate-300 transition hover:border-sky-500/50 hover:bg-[#0B1220]">
                <span className="inline-flex items-center gap-2">
                  <Upload className="h-4 w-4 text-sky-400" />
                  {selectedFileName
                    ? `${selectedFileName} (${selectedFileSize?.toLocaleString("en-US") ?? 0} bytes)`
                    : "Seleccionar archivo local para calcular SHA-256..."}
                </span>
                <input
                  type="file"
                  onChange={handleFileSelect}
                  className="hidden"
                />
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  LOCAL
                </span>
              </label>
            </div>

            <div>
              <label
                htmlFor="evidence-text-input"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                O pegar texto de certificación de hito
              </label>
              <textarea
                id="evidence-text-input"
                rows={4}
                value={evidenceText}
                onChange={(e) => handleComputeTextHash(e.target.value)}
                placeholder="Ej.: Acta de Certificación Hito 1 — Residencia Puerto Norte — Excavación y fundaciones aprobadas (2026-12-10)"
                className="w-full rounded-md border border-[#1C2638] bg-[#090D16] p-3 font-mono text-xs text-slate-200 placeholder-slate-600 focus:border-sky-500/60 focus:outline-none"
              />
            </div>
          </div>

          {/* Result & Comparison Column */}
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  2. Hash SHA-256 calculado localmente
                </span>
                {computedHash && (
                  <button
                    type="button"
                    onClick={() => setExpectedHash(computedHash)}
                    className="font-mono text-[10px] text-sky-400 hover:underline"
                  >
                    Usar como referencia
                  </button>
                )}
              </div>
              <div className="min-h-[46px] break-all rounded-md border border-[#1C2638] bg-[#060911] px-3 py-2.5 font-mono text-xs text-sky-300">
                {hashing
                  ? "Calculando SHA-256..."
                  : computedHash || "Esperando archivo o texto de certificación..."}
              </div>
              {hashError && (
                <p className="mt-1 font-mono text-[11px] text-rose-400">{hashError}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="expected-sha256-input"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                3. Comparar contra SHA-256 esperado (64 caracteres hex)
              </label>
              <input
                id="expected-sha256-input"
                type="text"
                value={expectedHash}
                onChange={(e) => setExpectedHash(e.target.value)}
                placeholder="Pega aquí el SHA-256 registrado del acta o metadato..."
                className="w-full rounded-md border border-[#1C2638] bg-[#090D16] px-3 py-2.5 font-mono text-xs text-slate-200 placeholder-slate-600 focus:border-sky-500/60 focus:outline-none"
              />
            </div>

            {hasComparison ? (
              <div
                className={`flex items-center gap-2.5 rounded-md border px-3.5 py-3 text-xs font-semibold ${
                  hashesMatch
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                }`}
              >
                {hashesMatch ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      COINCIDENCIA VERIFICADA — La evidencia coincide exactamente con el SHA-256 esperado.
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    <span>
                      DISCREPANCIA DETECTADA — El SHA-256 calculado no coincide con el hash esperado.
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-[#1C2638] bg-[#090D16] px-3.5 py-3 text-xs text-slate-400">
                Carga un archivo o pega un texto de certificación y añade un hash esperado para verificar integridad criptográfica.
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
