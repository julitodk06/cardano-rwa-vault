"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  FilePlus2,
  TableProperties,
} from "lucide-react";
import {
  adaInputToLovelace,
  buildTrancheSchedule,
  encodeMintRedeemerJson,
  encodeVaultDatumJson,
  extractPaymentVkh,
  formatAda,
  formatLovelace,
  MAX_FEE_BPS,
  utf8ToHex,
} from "@/lib/plutus";
import type { ProviderConfig, VaultDatum, VaultRecord, WalletSession } from "@/lib/types";

interface VaultIssuerFormProps {
  config: ProviderConfig;
  wallet: WalletSession | null;
  onCreateVault: (vault: VaultRecord) => void;
}

const DEFAULT_CREATOR_VKH = "1b4e9c7a2d6f8035a1e4c9b7d2f0836a5c1e9d4b7a2f6083c5e1a4d7";
const DEFAULT_BENEFICIARY_VKH = "6d2a8f4c9e1b7053d4a2f8c6e1b9073a5d2c8e4f1a7b9036c4d2e8f1";
const DEFAULT_TREASURY_VKH = "9a3f7c218d4b605e1a2c8f4d9e7b3105a6c2d8e4f1b7a903c5d2e4f6";

function getDefaultDeadlineDate(): string {
  const d = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 16);
}

export function VaultIssuerForm({ config, wallet, onCreateVault }: VaultIssuerFormProps) {
  const [projectName, setProjectName] = useState("Torre Ribera Sur — Estructura Hormigón");
  const [assetCode, setAssetCode] = useState("TRS-HORM-05");
  const [sector, setSector] = useState("Desarrollo Inmobiliario");
  const [location, setLocation] = useState("Córdoba Capital");
  const [beneficiaryInput, setBeneficiaryInput] = useState(DEFAULT_BENEFICIARY_VKH);
  const [treasuryInput, setTreasuryInput] = useState(DEFAULT_TREASURY_VKH);
  const [capitalAda, setCapitalAda] = useState("250000");
  const [milestonesTotal, setMilestonesTotal] = useState("4");
  const [deadlineInput, setDeadlineInput] = useState(getDefaultDeadlineDate);
  const [feeBpsInput, setFeeBpsInput] = useState("50");
  const [sharesAmountInput, setSharesAmountInput] = useState("250000");

  const [previewTab, setPreviewTab] = useState<"schedule" | "datum" | "mint">("schedule");
  const [copiedJson, setCopiedJson] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const creatorVkh = wallet?.paymentVkh || DEFAULT_CREATOR_VKH;
  const parsedBeneficiary = useMemo(() => extractPaymentVkh(beneficiaryInput), [beneficiaryInput]);
  const parsedTreasury = useMemo(() => extractPaymentVkh(treasuryInput), [treasuryInput]);
  const totalLovelace = useMemo(() => adaInputToLovelace(capitalAda), [capitalAda]);

  const milestonesNum = Number.parseInt(milestonesTotal, 10);
  const feeBpsNum = Number.parseInt(feeBpsInput, 10);
  const sharesBigInt = /^\d+$/.test(sharesAmountInput.trim()) ? BigInt(sharesAmountInput.trim()) : null;
  const deadlineMs = useMemo(() => {
    const parsed = Date.parse(deadlineInput);
    return Number.isFinite(parsed) ? BigInt(parsed) : null;
  }, [deadlineInput]);

  const vaultIdHex = useMemo(() => utf8ToHex(assetCode.trim() || "RWA-VAULT"), [assetCode]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (!projectName.trim()) errs.push("Ingresa el nombre del proyecto RWA.");
    if (!assetCode.trim() || vaultIdHex.length > 64) {
      errs.push("Código de activo inválido (máximo 32 bytes UTF-8 para AssetName).");
    }
    if (!parsedBeneficiary) {
      errs.push("Beneficiario inválido: usa dirección Preprod (addr_test1...) o VKH de 56 hex.");
    }
    if (!parsedTreasury) {
      errs.push("Tesorería inválida: usa dirección Preprod (addr_test1...) o VKH de 56 hex.");
    }
    if (totalLovelace === null || totalLovelace <= 0n) {
      errs.push("Capital en ADA debe ser mayor a 0.");
    }
    if (!Number.isInteger(milestonesNum) || milestonesNum < 1 || milestonesNum > 24) {
      errs.push("Hitos totales debe estar entre 1 y 24.");
    }
    if (!Number.isInteger(feeBpsNum) || feeBpsNum < 0 || feeBpsNum > MAX_FEE_BPS) {
      errs.push(`Comisión (fee_bps) debe estar entre 0 y ${MAX_FEE_BPS} (0.00% – 10.00%).`);
    }
    if (deadlineMs === null) {
      errs.push("Fecha de vencimiento inválida.");
    }
    if (sharesBigInt === null || sharesBigInt <= 0n) {
      errs.push("Cantidad de participaciones fraccionadas debe ser un entero > 0.");
    }
    return errs;
  }, [
    projectName,
    assetCode,
    vaultIdHex,
    parsedBeneficiary,
    parsedTreasury,
    totalLovelace,
    milestonesNum,
    feeBpsNum,
    deadlineMs,
    sharesBigInt,
  ]);

  const previewDatum: VaultDatum | null = useMemo(() => {
    if (validationErrors.length > 0 || !parsedBeneficiary || !parsedTreasury || !totalLovelace || !deadlineMs) {
      return null;
    }
    return {
      creator: creatorVkh,
      beneficiary: parsedBeneficiary.vkh,
      totalAmount: totalLovelace,
      releasedAmount: 0n,
      milestonesTotal: milestonesNum,
      milestonesCompleted: 0,
      deadline: deadlineMs,
      feeBps: feeBpsNum,
      treasury: parsedTreasury.vkh,
    };
  }, [
    validationErrors.length,
    creatorVkh,
    parsedBeneficiary,
    parsedTreasury,
    totalLovelace,
    milestonesNum,
    deadlineMs,
    feeBpsNum,
  ]);

  const trancheSchedule = useMemo(() => {
    if (!previewDatum) return [];
    return buildTrancheSchedule(
      previewDatum.totalAmount,
      previewDatum.milestonesTotal,
      previewDatum.feeBps
    );
  }, [previewDatum]);

  const datumJsonString = useMemo(() => {
    if (!previewDatum) return "";
    return JSON.stringify(encodeVaultDatumJson(previewDatum), null, 2);
  }, [previewDatum]);

  const mintRedeemerJsonString = useMemo(() => {
    if (!sharesBigInt) return "";
    return JSON.stringify(
      encodeMintRedeemerJson({
        kind: "MintVaultShares",
        vaultIdHex,
        amount: sharesBigInt,
      }),
      null,
      2
    );
  }, [vaultIdHex, sharesBigInt]);

  function handleCopyPreview() {
    const content = previewTab === "mint" ? mintRedeemerJsonString : datumJsonString;
    if (!content) return;
    navigator.clipboard?.writeText(content);
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1500);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!previewDatum || !sharesBigInt) return;

    setSubmitting(true);
    setSubmitNotice(null);

    try {
      let signatureNote = "Bóveda estructurada con VaultDatum determinístico y agregada al libro de operaciones.";

      if (wallet && wallet.networkId === 0 && wallet.api.signData) {
        const attestationPayload = utf8ToHex(
          `RWA_VAULT_CREATE:${assetCode.trim()}:${previewDatum.totalAmount.toString()}:${previewDatum.milestonesTotal}`
        );
        await wallet.api.signData(wallet.changeAddressHex, attestationPayload);
        signatureNote = `Atribución firmada vía CIP-30 (${wallet.walletLabel}, Preprod) y bóveda registrada en el panel de operaciones.`;
      }

      const syntheticHash = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, "0")
      ).join("");

      const newVault: VaultRecord = {
        id: `session-${Date.now()}`,
        projectName: projectName.trim(),
        assetCode: assetCode.trim().toUpperCase(),
        sector: sector.trim() || "Activo Real (RWA)",
        location: location.trim() || "Cardano Preprod",
        utxoRef: `${syntheticHash}#0`,
        scriptAddress:
          config.vaultScriptAddress ||
          "addr_test1wq0rwa7vault9preprod8milestone6script4placeholder0000000",
        sharePolicyId:
          config.sharePolicyId ||
          "c4a8f19d7e2b6053a1d4f8c9b0e27461d5a3829f1c7e4b602a9d3e51",
        shareAssetNameHex: vaultIdHex,
        shareSupply: sharesBigInt,
        lockedLovelace: previewDatum.totalAmount,
        datum: previewDatum,
        source: "session-draft",
        status: "active",
        lastTxHash: syntheticHash,
      };

      onCreateVault(newVault);
      setSubmitNotice({ ok: true, text: signatureNote });
    } catch (err) {
      setSubmitNotice({
        ok: false,
        text: err instanceof Error ? err.message : "Firma CIP-30 cancelada o rechazada.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Left: Configuration Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-lg border border-[#1C2638] bg-[#0F1623] p-5 xl:col-span-6"
      >
        <div className="flex items-center justify-between border-b border-[#1C2638] pb-3">
          <div className="flex items-center gap-2">
            <FilePlus2 className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Emisión de Bóveda RWA &amp; Participaciones
            </h2>
          </div>
          <span className="font-mono-tabular text-[11px] text-slate-400">
            rwa_milestone_vault + vault_share_policy
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Proyecto / Activo Subyacente
            </label>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Identificador de Activo (<code>vault_id</code>)
            </label>
            <input
              type="text"
              value={assetCode}
              onChange={(e) => setAssetCode(e.target.value)}
              className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 uppercase focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Sector / Jurisdicción
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                placeholder="Sector"
                className="w-full rounded-md border border-[#243047] bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Ubicación"
                className="w-full rounded-md border border-[#243047] bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">
                Beneficiario (<code>addr_test1...</code> o 28-byte VKH)
              </label>
              {parsedBeneficiary && (
                <span className="font-mono-tabular text-[10px] text-emerald-400">
                  VKH válido ({parsedBeneficiary.format})
                </span>
              )}
            </div>
            <input
              type="text"
              value={beneficiaryInput}
              onChange={(e) => setBeneficiaryInput(e.target.value)}
              className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">
                Tesorería del Protocolo (<code>treasury</code> VKH / <code>addr_test1...</code>)
              </label>
              {parsedTreasury && (
                <span className="font-mono-tabular text-[10px] text-emerald-400">
                  VKH válido ({parsedTreasury.format})
                </span>
              )}
            </div>
            <input
              type="text"
              value={treasuryInput}
              onChange={(e) => setTreasuryInput(e.target.value)}
              className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Capital Bloqueado (ADA)
            </label>
            <input
              type="text"
              value={capitalAda}
              onChange={(e) => setCapitalAda(e.target.value)}
              className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            {totalLovelace !== null && (
              <p className="font-mono-tabular mt-1 text-[10px] text-slate-500">
                = {formatLovelace(totalLovelace)} lovelace
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Hitos Totales (<code>milestones_total</code>)
            </label>
            <input
              type="number"
              min={1}
              max={24}
              value={milestonesTotal}
              onChange={(e) => setMilestonesTotal(e.target.value)}
              className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Vencimiento (<code>deadline</code> UTC)
            </label>
            <input
              type="datetime-local"
              value={deadlineInput}
              onChange={(e) => setDeadlineInput(e.target.value)}
              className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            {deadlineMs !== null && (
              <p className="font-mono-tabular mt-1 text-[10px] text-slate-500">
                POSIX ms: {deadlineMs.toString()}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Comisión (<code>fee_bps</code>)
              </label>
              <input
                type="number"
                min={0}
                max={MAX_FEE_BPS}
                value={feeBpsInput}
                onChange={(e) => setFeeBpsInput(e.target.value)}
                className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <p className="font-mono-tabular mt-1 text-[10px] text-slate-500">
                {Number.isFinite(feeBpsNum) ? `${(feeBpsNum / 100).toFixed(2)}%` : "—"}
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Participaciones
              </label>
              <input
                type="text"
                value={sharesAmountInput}
                onChange={(e) => setSharesAmountInput(e.target.value)}
                className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <p className="font-mono-tabular mt-1 text-[10px] text-slate-500">
                MintVaultShares
              </p>
            </div>
          </div>
        </div>

        {/* Creator identity note */}
        <div className="rounded-md border border-[#1C2638] bg-[#090D16] px-3 py-2 text-[11px]">
          <span className="text-slate-400">Creator VKH (campo 0 del VaultDatum): </span>
          <span className="font-mono-tabular break-all text-sky-300">{creatorVkh}</span>
          {!wallet && (
            <span className="ml-1.5 text-slate-500">(conecta CIP-30 para usar tu VKH)</span>
          )}
        </div>

        {validationErrors.length > 0 && (
          <div className="space-y-1 rounded-md border border-red-500/30 bg-red-950/30 p-3 text-xs text-red-200">
            {validationErrors.map((err) => (
              <div key={err} className="flex items-start gap-1.5">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}

        {submitNotice && (
          <div
            className={`flex items-start gap-2 rounded-md border p-3 text-xs ${
              submitNotice.ok
                ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-200"
                : "border-red-500/30 bg-red-950/30 text-red-200"
            }`}
          >
            {submitNotice.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            )}
            <span>{submitNotice.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={validationErrors.length > 0 || submitting}
          className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitting
            ? "Procesando firma CIP-30…"
            : wallet
              ? `Emitir Bóveda RWA (${wallet.walletLabel} Preprod)`
              : "Emitir Bóveda RWA en Panel de Operaciones"}
        </button>
      </form>

      {/* Right: Deterministic VaultDatum & Tranche Schedule Preview */}
      <div className="flex flex-col rounded-lg border border-[#1C2638] bg-[#0F1623] p-5 xl:col-span-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1C2638] pb-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPreviewTab("schedule")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
                previewTab === "schedule"
                  ? "bg-sky-500/15 text-sky-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <TableProperties className="h-3.5 w-3.5" />
              Cronograma de Tramos
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab("datum")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
                previewTab === "datum"
                  ? "bg-sky-500/15 text-sky-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              VaultDatum (CIP-57)
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab("mint")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
                previewTab === "mint"
                  ? "bg-sky-500/15 text-sky-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              MintRedeemer
            </button>
          </div>

          {previewTab !== "schedule" && (
            <button
              type="button"
              onClick={handleCopyPreview}
              className="flex items-center gap-1 rounded border border-[#243047] px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/40"
            >
              {copiedJson ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  Copiar JSON
                </>
              )}
            </button>
          )}
        </div>

        <div className="mt-4 flex-1">
          {previewTab === "schedule" ? (
            trancheSchedule.length > 0 ? (
              <div className="space-y-3">
                <div className="overflow-x-auto rounded-md border border-[#1C2638]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#1C2638] bg-[#090D16] text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Hito</th>
                        <th className="px-3 py-2 text-right">Tramo Bruto</th>
                        <th className="px-3 py-2 text-right">Fee ({feeBpsNum} bps)</th>
                        <th className="px-3 py-2 text-right">Neto Benef.</th>
                        <th className="px-3 py-2 text-right">Remanente</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1C2638] font-mono-tabular">
                      {trancheSchedule.map((row) => (
                        <tr key={row.milestoneIndex} className="hover:bg-[#141D2E]/50">
                          <td className="px-3 py-2 text-slate-200">
                            #{row.milestoneIndex}
                            {row.isFinalMilestone && (
                              <span className="ml-1.5 rounded bg-sky-500/15 px-1 py-0.5 text-[9px] text-sky-300">
                                FINAL
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-200">
                            {formatAda(row.trancheLovelace, 4)}
                          </td>
                          <td className="px-3 py-2 text-right text-violet-300">
                            {formatAda(row.feeLovelace, 4)}
                          </td>
                          <td className="px-3 py-2 text-right text-emerald-300">
                            {formatAda(row.beneficiaryPayoutLovelace, 4)}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-400">
                            {formatAda(row.remainingLockedLovelace, 4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <p className="text-[11px] text-slate-400">
                  Invariante eUTxO: el último hito absorbe cualquier residuo de división entera en
                  lovelace (<code>total_amount - released_amount</code>) para vaciar exactamente el
                  UTxO del script.
                </p>
              </div>
            ) : (
              <div className="flex h-48 items-center justify-center rounded-md border border-dashed border-[#243047] text-xs text-slate-500">
                Corrige los parámetros del formulario para calcular los tramos determinísticos.
              </div>
            )
          ) : (
            <div className="space-y-2">
              <pre className="font-mono-tabular max-h-[380px] overflow-auto rounded-md border border-[#1C2638] bg-[#090D16] p-3.5 text-[11px] leading-relaxed text-sky-200">
                {previewTab === "datum"
                  ? datumJsonString || "// Completa parámetros válidos para generar VaultDatum"
                  : mintRedeemerJsonString || "// Completa cantidad de shares para generar MintRedeemer"}
              </pre>
              <p className="text-[11px] text-slate-400">
                {previewTab === "datum"
                  ? "Constr 0 con 9 campos exactos compatibles con rwa_milestone_vault.ak (Plutus V3)."
                  : "Constr 0 [vault_id, amount] compatible con vault_share_policy.ak (one-shot UTxO)."}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
