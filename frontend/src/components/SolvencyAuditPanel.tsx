"use client";

import { useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  RefreshCw,
  RotateCcw,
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

// Snapshot confirmado en Preprod tras la transacción ReleaseMilestone (Hito 1/4).
const PREPROD_REFERENCE_SOLVENCY = {
  totalLovelace: 1_000_000_000n,
  lockedLovelace: 750_000_000n,
  releasedGrossLovelace: 250_000_000n,
  releasedNetLovelace: 248_750_000n,
  feeCollectedLovelace: 1_250_000n,
  milestonesCompleted: 1,
  milestonesTotal: 4,
  feeBps: 50,
};

const SAMPLE_MILESTONE_ACTA = [
  "ACTA DE CERTIFICACIÓN DE HITO 1/4 — RESIDENCIA PUERTO NORTE",
  "Proyecto: Edificio Residencial Puerto Norte — Tramo Obra Gruesa",
  "Red: Cardano Preprod (networkId = 0)",
  "Hito verificado: 1/4 — Excavación, pilotaje y fundaciones aprobadas",
  "Liberación: 250.00 tADA brutos (248.75 tADA netos + 1.25 tADA comisión 50 bps)",
  "Custodia remanente: 750.00 tADA · Reembolsos: 0%",
  `Transacción Preprod: ${PREPROD_VERIFIED_TXS.releaseMilestone1}`,
].join("\n");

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
  const [evidenceText, setEvidenceText] = useState("");
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [selectedFileSize, setSelectedFileSize] = useState<number | null>(null);
  const [computedHash, setComputedHash] = useState<string>("");
  const [expectedHash, setExpectedHash] = useState<string>("");
  const [hashing, setHashing] = useState(false);
  const [hashError, setHashError] = useState<string | null>(null);
  const [sampleLoaded, setSampleLoaded] = useState(false);
  const [sampleTampered, setSampleTampered] = useState(false);

  const primaryLiveVault = liveVaults[0];
  const isLiveVault = Boolean(primaryLiveVault);

  const totalLovelace = primaryLiveVault
    ? primaryLiveVault.datum.totalAmount
    : PREPROD_REFERENCE_SOLVENCY.totalLovelace;
  const lockedLovelace = primaryLiveVault
    ? primaryLiveVault.lockedLovelace
    : PREPROD_REFERENCE_SOLVENCY.lockedLovelace;
  const releasedGrossLovelace = primaryLiveVault
    ? primaryLiveVault.datum.releasedAmount
    : PREPROD_REFERENCE_SOLVENCY.releasedGrossLovelace;
  const feeBps = primaryLiveVault ? primaryLiveVault.datum.feeBps : PREPROD_REFERENCE_SOLVENCY.feeBps;
  const feeCollectedLovelace = primaryLiveVault
    ? (releasedGrossLovelace * BigInt(feeBps)) / 10_000n
    : PREPROD_REFERENCE_SOLVENCY.feeCollectedLovelace;
  const releasedNetLovelace = releasedGrossLovelace - feeCollectedLovelace;
  const milestonesCompleted = primaryLiveVault
    ? primaryLiveVault.datum.milestonesCompleted
    : PREPROD_REFERENCE_SOLVENCY.milestonesCompleted;
  const milestonesTotal = primaryLiveVault
    ? primaryLiveVault.datum.milestonesTotal
    : PREPROD_REFERENCE_SOLVENCY.milestonesTotal;

  const progressPct =
    milestonesTotal > 0 ? Math.min(100, Math.round((milestonesCompleted / milestonesTotal) * 100)) : 0;

  const settingsPaused = settingsStatus?.paused ?? false;
  const settingsLive = settingsStatus?.source === "live";
  const isFullyLive = isLiveVault && settingsLive;
  const providerLabel = config.provider === "blockfrost" ? "Blockfrost" : "Koios";

  const vaultAddress = config.vaultScriptAddress || DEFAULT_PREPROD_VAULT_SCRIPT_ADDRESS;
  const sharePolicyId = config.sharePolicyId || DEFAULT_PREPROD_SHARE_POLICY_ID;
  const settingsAddress = settingsStatus?.settingsAddress || DEFAULT_PREPROD_SETTINGS_ADDRESS;
  const settingsPolicyId = settingsStatus?.settingsPolicyId || DEFAULT_PREPROD_SETTINGS_POLICY_ID;

  async function computeHashFromText(nextText: string): Promise<string> {
    const bytes = new TextEncoder().encode(nextText);
    return sha256Hex(bytes.buffer as ArrayBuffer);
  }

  async function handleComputeTextHash(nextText: string) {
    setEvidenceText(nextText);
    setSelectedFileName(null);
    setSelectedFileSize(null);
    setHashError(null);
    if (sampleLoaded && nextText !== SAMPLE_MILESTONE_ACTA) {
      setSampleTampered(true);
    } else if (nextText === SAMPLE_MILESTONE_ACTA) {
      setSampleTampered(false);
    }
    if (!nextText) {
      setComputedHash("");
      setSampleLoaded(false);
      setSampleTampered(false);
      return;
    }
    try {
      setHashing(true);
      const hex = await computeHashFromText(nextText);
      setComputedHash(hex);
    } catch (err) {
      setHashError(err instanceof Error ? err.message : "Error calculando SHA-256 en el navegador.");
    } finally {
      setHashing(false);
    }
  }

  async function handleLoadSampleActa() {
    setHashError(null);
    setSelectedFileName(null);
    setSelectedFileSize(null);
    setEvidenceText(SAMPLE_MILESTONE_ACTA);
    try {
      setHashing(true);
      const hex = await computeHashFromText(SAMPLE_MILESTONE_ACTA);
      setComputedHash(hex);
      setExpectedHash(hex);
      setSampleLoaded(true);
      setSampleTampered(false);
    } catch (err) {
      setHashError(err instanceof Error ? err.message : "Error calculando SHA-256 en el navegador.");
    } finally {
      setHashing(false);
    }
  }

  async function handleToggleTamperCharacter() {
    if (!evidenceText) return;
    if (sampleTampered && sampleLoaded) {
      await handleComputeTextHash(SAMPLE_MILESTONE_ACTA);
      return;
    }
    const lastChar = evidenceText.slice(-1);
    const alteredChar = lastChar === "X" ? "Y" : "X";
    const alteredText = `${evidenceText.slice(0, -1)}${alteredChar}`;
    await handleComputeTextHash(alteredText);
  }

  function handleResetVerifier() {
    setEvidenceText("");
    setSelectedFileName(null);
    setSelectedFileSize(null);
    setComputedHash("");
    setExpectedHash("");
    setHashError(null);
    setSampleLoaded(false);
    setSampleTampered(false);
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setHashError(null);
    setEvidenceText("");
    setSampleLoaded(false);
    setSampleTampered(false);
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
      detail: "Publicación on-chain de gobernanza (pause_protocol = false)",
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
      <section className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1C2638] pb-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-100">
                Auditoría y Solvencia RWA
              </h2>
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                Cardano Preprod · networkId = 0
              </span>
              {loadingAudit ? (
                <span className="inline-flex items-center gap-1.5 rounded border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-200">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" />
                  Consultando {providerLabel}…
                </span>
              ) : isFullyLive ? (
                <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  En vivo · {providerLabel} Preprod
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                  Referencia verificada Preprod
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {isFullyLive ? (
                <>
                  Lectura directa de UTxOs de la bóveda y del circuito{" "}
                  <span className="font-mono text-slate-300">Settings</span> vía{" "}
                  <span className="font-mono text-sky-300">{providerLabel}</span>.
                </>
              ) : (
                <>
                  Mostrando estado verificado en Preprod (750.00 tADA bloqueados · Hito 1/4: 248.75 tADA netos + 1.25 tADA fee 50 bps · 0% en reembolsos) mientras{" "}
                  <span className="font-mono text-sky-300">{providerLabel}</span> no retorna UTxOs activos.
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onRefreshAudit}
            disabled={loadingAudit}
            className="inline-flex items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingAudit ? "animate-spin" : ""}`} />
            {loadingAudit ? "Sincronizando…" : "Actualizar desde Preprod"}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
              <span>Gobernanza Settings</span>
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
              {settingsPaused ? "PAUSADO" : "OPERATIVO"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              pause_protocol = {settingsPaused ? "true" : "false"} ·{" "}
              {settingsLive ? `${providerLabel} live` : "referencia Preprod"}
            </div>
          </div>

          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Custodia Bloqueada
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
              Liberado al Beneficiario
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-emerald-300">
              {formatAda(releasedNetLovelace)} tADA
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              Bruto liberado: <span className="text-slate-200">{formatAda(releasedGrossLovelace)} tADA</span>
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
              0% en reembolsos y cancelación mutua
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-md border border-[#1C2638] bg-[#090D16] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-300">
              Avance de Certificación ({milestonesCompleted} de {milestonesTotal} hitos)
            </span>
            <span className="font-mono text-slate-400">
              Liberado {formatAda(releasedGrossLovelace)} tADA · En custodia {formatAda(lockedLovelace)} tADA
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-sky-400 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {settingsStatus?.error && (
            <div className="mt-2.5 flex items-center gap-2 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 font-mono text-[11px] text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Latencia o límite en {providerLabel}: operando con referencia verificada Preprod ({settingsStatus.error}).
              </span>
            </div>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-md border border-[#1C2638] bg-[#090D16] p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Contratos y Políticas en Preprod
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
                  vault_share_policy (Share Policy ID)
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

      <section className="rounded-lg border border-[#1C2638] bg-[#0F1623] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1C2638] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Verificador Local de Evidencia (SHA-256)
              </h2>
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                100% Local · crypto.subtle
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Calcula el hash <span className="font-mono text-slate-300">SHA-256</span> de un acta o archivo directamente en el navegador, sin envíos externos, y compáralo contra el digest esperado.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadSampleActa}
              disabled={hashing}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Probar con acta de ejemplo
            </button>

            {evidenceText && expectedHash && (
              <button
                type="button"
                onClick={handleToggleTamperCharacter}
                disabled={hashing}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {sampleTampered ? "Restaurar acta original" : "Alterar 1 carácter"}
              </button>
            )}

            {(evidenceText || selectedFileName || expectedHash) && (
              <button
                type="button"
                onClick={handleResetVerifier}
                className="inline-flex items-center gap-1 rounded-md border border-[#2A3954] bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Limpiar
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                1. Cargar archivo local (PDF, JSON, TXT, imagen)
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-dashed border-[#2A3954] bg-[#090D16] px-4 py-3 text-xs text-slate-300 transition hover:border-sky-500/50 hover:bg-[#0B1220]">
                <span className="inline-flex items-center gap-2">
                  <Upload className="h-4 w-4 text-sky-400" />
                  {selectedFileName
                    ? `${selectedFileName} (${selectedFileSize?.toLocaleString("en-US") ?? 0} bytes)`
                    : "Seleccionar archivo para calcular SHA-256…"}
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
                O editar texto del acta de certificación
              </label>
              <textarea
                id="evidence-text-input"
                rows={5}
                value={evidenceText}
                onChange={(e) => handleComputeTextHash(e.target.value)}
                placeholder="Usa «Probar con acta de ejemplo» o pega el texto del certificado de hito…"
                className="w-full rounded-md border border-[#1C2638] bg-[#090D16] p-3 font-mono text-xs leading-relaxed text-slate-200 placeholder-slate-600 focus:border-sky-500/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  2. Hash SHA-256 calculado en navegador
                </span>
                {computedHash && (
                  <button
                    type="button"
                    onClick={() => setExpectedHash(computedHash)}
                    className="font-mono text-[10px] text-sky-400 hover:underline"
                  >
                    Fijar como esperado
                  </button>
                )}
              </div>
              <div className="min-h-[46px] break-all rounded-md border border-[#1C2638] bg-[#060911] px-3 py-2.5 font-mono text-xs text-sky-300">
                {hashing
                  ? "Calculando SHA-256…"
                  : computedHash || "Esperando archivo o texto de certificación…"}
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
                3. Hash SHA-256 esperado (64 caracteres hex)
              </label>
              <input
                id="expected-sha256-input"
                type="text"
                value={expectedHash}
                onChange={(e) => setExpectedHash(e.target.value)}
                placeholder="Pega aquí el SHA-256 de referencia…"
                className="w-full rounded-md border border-[#1C2638] bg-[#090D16] px-3 py-2.5 font-mono text-xs text-slate-200 placeholder-slate-600 focus:border-sky-500/60 focus:outline-none"
              />
            </div>

            {hasComparison ? (
              <div
                className={`flex items-start gap-2.5 rounded-md border px-3.5 py-3 text-xs font-semibold ${
                  hashesMatch
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                }`}
              >
                {hashesMatch ? (
                  <>
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <div>
                      <div>COINCIDENCIA VERIFICADA</div>
                      <p className="mt-0.5 font-normal text-emerald-200/80">
                        El digest SHA-256 local coincide con el hash esperado. Puedes modificar cualquier carácter del acta para comprobar la detección de alteraciones.
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div>
                      <div>DISCREPANCIA DETECTADA</div>
                      <p className="mt-0.5 font-normal text-rose-200/80">
                        El contenido actual genera un SHA-256 distinto al hash esperado.
                      </p>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-[#1C2638] bg-[#090D16] px-3.5 py-3 text-xs text-slate-400">
                Haz clic en <span className="font-semibold text-emerald-300">Probar con acta de ejemplo</span> o carga un archivo local junto a su hash esperado para verificar integridad criptográfica.
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
