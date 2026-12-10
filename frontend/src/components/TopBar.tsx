"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { formatAda, truncateHash } from "@/lib/plutus";
import type {
  DetectedWallet,
  NetworkTip,
  ProviderConfig,
  SupportedWalletKey,
  WalletSession,
} from "@/lib/types";

interface TopBarProps {
  config: ProviderConfig;
  tip: NetworkTip | null;
  tipError: string | null;
  loadingTip: boolean;
  onRefreshChain: () => void;
  onOpenProviderModal: () => void;
  detectedWallets: DetectedWallet[];
  wallet: WalletSession | null;
  walletError: string | null;
  connectingWallet: boolean;
  onConnectWallet: (key: SupportedWalletKey) => void;
  onDisconnectWallet: () => void;
}

export function TopBar({
  config,
  tip,
  tipError,
  loadingTip,
  onRefreshChain,
  onOpenProviderModal,
  detectedWallets,
  wallet,
  walletError,
  connectingWallet,
  onConnectWallet,
  onDisconnectWallet,
}: TopBarProps) {
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setWalletMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const wrongNetwork = wallet !== null && wallet.networkId !== 0;

  return (
    <header className="sticky top-0 z-30 border-b border-[#1C2638] bg-[#090D16]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand & Network Identity */}
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#243047] bg-[#0F1623] text-sky-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-base">
                CARDANO RWA VAULT
              </h1>
              <span className="font-mono-tabular rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-amber-300">
                PREPROD
              </span>
              <span className="font-mono-tabular hidden rounded border border-[#243047] bg-[#0F1623] px-1.5 py-0.5 text-[10px] text-slate-400 md:inline-block">
                PLUTUS V3
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Custodia programable por hitos eUTxO &amp; emisión fraccionada
            </p>
          </div>
        </div>

        {/* Right Controls: Tip Status, Provider Config, CIP-30 Wallet */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Preprod Chain Status */}
          <div className="hidden items-center gap-2 rounded-md border border-[#1C2638] bg-[#0F1623] px-3 py-1.5 text-xs lg:flex">
            <Activity
              className={`h-3.5 w-3.5 ${
                tip ? "text-emerald-400" : tipError ? "text-amber-400" : "text-slate-500"
              }`}
            />
            {tip ? (
              <span className="font-mono-tabular text-slate-300">
                Ep <strong className="text-slate-100">{tip.epochNo}</strong> · Blk{" "}
                <strong className="text-slate-100">{tip.blockNo.toLocaleString()}</strong>
              </span>
            ) : (
              <span className="font-mono-tabular text-slate-400">
                {loadingTip ? "Sincronizando Preprod…" : "Sin tip en vivo"}
              </span>
            )}
            <button
              type="button"
              onClick={onRefreshChain}
              disabled={loadingTip}
              title="Actualizar estado de Preprod"
              className="ml-1 rounded p-0.5 text-slate-400 transition hover:bg-[#1C2638] hover:text-slate-100 disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingTip ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* Runtime Provider Selector Button */}
          <button
            type="button"
            onClick={onOpenProviderModal}
            className="flex items-center gap-2 rounded-md border border-[#243047] bg-[#0F1623] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-[#141D2E]"
          >
            <Server className="h-3.5 w-3.5 text-sky-400" />
            <span className="uppercase tracking-wide">
              {config.provider === "blockfrost" ? "Blockfrost" : "Koios"}
            </span>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                config.provider === "koios" || config.blockfrostKey.trim()
                  ? "bg-emerald-400"
                  : "bg-amber-400"
              }`}
            />
          </button>

          {/* CIP-30 Wallet Dropdown */}
          <div className="relative" ref={menuRef}>
            {wallet ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setWalletMenuOpen((v) => !v)}
                  className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs transition ${
                    wrongNetwork
                      ? "border-red-500/50 bg-red-950/40 text-red-200"
                      : "border-emerald-500/40 bg-emerald-950/30 text-emerald-100 hover:bg-emerald-950/50"
                  }`}
                >
                  <Wallet className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="font-mono-tabular font-medium">
                    {formatAda(wallet.balanceLovelace, 2)} tADA
                  </span>
                  <span className="hidden font-mono-tabular text-slate-400 sm:inline">
                    {truncateHash(wallet.changeAddressBech32, 10, 6)}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setWalletMenuOpen((v) => !v)}
                disabled={connectingWallet}
                className="flex items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>{connectingWallet ? "Conectando…" : "Conectar Wallet CIP-30"}</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            )}

            {walletMenuOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-lg border border-[#243047] bg-[#0F1623] p-3 shadow-2xl">
                {wallet ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#1C2638] pb-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-100">
                          {wallet.walletLabel} (CIP-30)
                        </p>
                        <p className="font-mono-tabular text-[11px] text-slate-400">
                          Network ID: {wallet.networkId}{" "}
                          {wallet.networkId === 0 ? "(Preprod / Testnet)" : "(Mainnet — cambiar a Preprod)"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onDisconnectWallet();
                          setWalletMenuOpen(false);
                        }}
                        className="flex items-center gap-1 rounded border border-[#243047] px-2 py-1 text-[11px] text-slate-300 hover:border-red-500/40 hover:text-red-300"
                      >
                        <LogOut className="h-3 w-3" />
                        Salir
                      </button>
                    </div>

                    <div className="space-y-1.5 text-[11px]">
                      <div>
                        <span className="text-slate-400">Dirección Preprod:</span>
                        <p className="font-mono-tabular break-all text-slate-200">
                          {wallet.changeAddressBech32}
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">Payment VKH (28 bytes):</span>
                        <p className="font-mono-tabular break-all text-sky-300">
                          {wallet.paymentVkh || "—"}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-slate-400">UTxOs disponibles:</span>
                        <span className="font-mono-tabular text-slate-200">{wallet.utxoCount}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between border-b border-[#1C2638] pb-2">
                      <span className="text-xs font-semibold text-slate-200">
                        Wallets CIP-30 (Preprod)
                      </span>
                      <span className="font-mono-tabular text-[10px] text-slate-400">
                        window.cardano
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {detectedWallets.map((w) => (
                        <button
                          key={w.key}
                          type="button"
                          disabled={!w.installed || connectingWallet}
                          onClick={() => {
                            onConnectWallet(w.key);
                            setWalletMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-md border border-[#1C2638] bg-[#090D16] px-3 py-2 text-left text-xs transition hover:border-sky-500/40 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <span className="font-medium text-slate-200">{w.label}</span>
                          <span
                            className={`font-mono-tabular text-[10px] ${
                              w.installed ? "text-emerald-400" : "text-slate-500"
                            }`}
                          >
                            {w.installed ? `Detectada${w.apiVersion ? ` v${w.apiVersion}` : ""}` : "No instalada"}
                          </span>
                        </button>
                      ))}
                    </div>
                    {walletError && (
                      <p className="rounded border border-red-500/30 bg-red-950/30 px-2 py-1.5 text-[11px] text-red-300">
                        {walletError}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500">
                      Configura tu wallet en red <strong>Preprod</strong> antes de firmar transacciones.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Warning banner if connected to Mainnet */}
      {wrongNetwork && (
        <div className="border-t border-red-500/30 bg-red-950/40 px-4 py-2 text-xs text-red-200">
          <div className="mx-auto flex max-w-[1440px] items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>
              La wallet conectada reporta <strong>Network ID {wallet.networkId} (Mainnet)</strong>. Cambia a{" "}
              <strong>Cardano Preprod (Network ID 0)</strong> en tu extensión CIP-30 para operar.
            </span>
          </div>
        </div>
      )}
    </header>
  );
}
