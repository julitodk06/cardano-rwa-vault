"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, RotateCcw, Server, X, AlertCircle } from "lucide-react";
import { fetchPreprodTip } from "@/lib/provider";
import type { ProviderConfig, ProviderKind } from "@/lib/types";

interface ProviderModalProps {
  open: boolean;
  config: ProviderConfig;
  onClose: () => void;
  onSave: (next: ProviderConfig) => void;
  onResetEnv: () => void;
}

export function ProviderModal({
  open,
  config,
  onClose,
  onSave,
  onResetEnv,
}: ProviderModalProps) {
  const [provider, setProvider] = useState<ProviderKind>(config.provider);
  const [blockfrostKey, setBlockfrostKey] = useState(config.blockfrostKey);
  const [koiosToken, setKoiosToken] = useState(config.koiosToken);
  const [vaultScriptAddress, setVaultScriptAddress] = useState(config.vaultScriptAddress);
  const [sharePolicyId, setSharePolicyId] = useState(config.sharePolicyId);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (open) {
      setProvider(config.provider);
      setBlockfrostKey(config.blockfrostKey);
      setKoiosToken(config.koiosToken);
      setVaultScriptAddress(config.vaultScriptAddress);
      setSharePolicyId(config.sharePolicyId);
      setTestResult(null);
    }
  }, [open, config]);

  if (!open) return null;

  const draft: ProviderConfig = {
    provider,
    blockfrostKey: blockfrostKey.trim(),
    koiosToken: koiosToken.trim(),
    network: "preprod",
    vaultScriptAddress: vaultScriptAddress.trim(),
    sharePolicyId: sharePolicyId.trim(),
  };

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const tip = await fetchPreprodTip(draft);
      setTestResult({
        ok: true,
        message: `Preprod conectado · Epoch ${tip.epochNo} · Bloque #${tip.blockNo.toLocaleString()} (slot ${tip.slotNo.toLocaleString()})`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Error de conexión con el proveedor.",
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-lg border border-[#28364F] bg-[#0F1623] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1C2638] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Server className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Proveedor de Datos Cardano Preprod
              </h2>
              <p className="text-xs text-slate-400">
                Cambio en tiempo de ejecución sin reiniciar el servidor (persistido en localStorage)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-[#1C2638] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {/* Provider Toggle */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setProvider("koios")}
              className={`rounded-md border px-3 py-2.5 text-left transition ${
                provider === "koios"
                  ? "border-sky-500/60 bg-sky-500/10 text-slate-100"
                  : "border-[#1C2638] bg-[#090D16] text-slate-400 hover:border-[#28364F]"
              }`}
            >
              <div className="text-xs font-semibold">Koios Preprod</div>
              <div className="text-[11px] text-slate-400">
                Sin API key obligatoria · token opcional
              </div>
            </button>
            <button
              type="button"
              onClick={() => setProvider("blockfrost")}
              className={`rounded-md border px-3 py-2.5 text-left transition ${
                provider === "blockfrost"
                  ? "border-sky-500/60 bg-sky-500/10 text-slate-100"
                  : "border-[#1C2638] bg-[#090D16] text-slate-400 hover:border-[#28364F]"
              }`}
            >
              <div className="text-xs font-semibold">Blockfrost Preprod</div>
              <div className="text-[11px] text-slate-400">
                Requiere project_id (preprod…)
              </div>
            </button>
          </div>

          {provider === "blockfrost" ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Blockfrost Preprod API Key (<code>NEXT_PUBLIC_BLOCKFROST_KEY</code>)
              </label>
              <input
                type="password"
                value={blockfrostKey}
                onChange={(e) => setBlockfrostKey(e.target.value)}
                placeholder="preprodXXXXXXXXXXXXXXXXXXXXXXXX"
                className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Koios Bearer Token — Opcional (<code>NEXT_PUBLIC_KOIOS_TOKEN</code>)
              </label>
              <input
                type="password"
                value={koiosToken}
                onChange={(e) => setKoiosToken(e.target.value)}
                placeholder="Dejar vacío para acceso público a preprod.koios.rest"
                className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          <div className="border-t border-[#1C2638] pt-3 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Vault Script Address en Preprod (<code>NEXT_PUBLIC_VAULT_SCRIPT_ADDRESS</code>)
              </label>
              <input
                type="text"
                value={vaultScriptAddress}
                onChange={(e) => setVaultScriptAddress(e.target.value)}
                placeholder="addr_test1w..."
                className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Vault Share Policy ID (<code>NEXT_PUBLIC_SHARE_POLICY_ID</code>)
              </label>
              <input
                type="text"
                value={sharePolicyId}
                onChange={(e) => setSharePolicyId(e.target.value)}
                placeholder="56 caracteres hexadecimales"
                className="font-mono-tabular w-full rounded-md border border-[#243047] bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                testResult.ok
                  ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-200"
                  : "border-red-500/30 bg-red-950/30 text-red-200"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
              )}
              <span className="font-mono-tabular">{testResult.message}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1C2638] px-5 py-3">
          <button
            type="button"
            onClick={() => {
              onResetEnv();
              onClose();
            }}
            className="flex items-center gap-1.5 rounded-md border border-[#243047] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#141D2E]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar .env
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="rounded-md border border-[#243047] bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500/40 disabled:opacity-50"
            >
              {testing ? "Probando…" : "Probar conexión"}
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="rounded-md bg-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
            >
              Aplicar en runtime
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
