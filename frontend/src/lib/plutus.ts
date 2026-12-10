import type {
  MintRedeemer,
  PlutusDataJson,
  TrancheBreakdown,
  VaultDatum,
  VaultRedeemer,
  VaultStatus,
} from "./types";

export const LOVELACE_PER_ADA = 1_000_000n;
export const BPS_DENOMINATOR = 10_000n;
export const MAX_FEE_BPS = 1000;

/**
 * Exact tranche calculation matching on-chain Aiken integer division:
 * - k < milestones_total: tranche = total_amount / milestones_total
 * - k == milestones_total: tranche = total_amount - released_amount (absorbs integer remainder)
 */
export function calculateTranche(
  datum: Pick<VaultDatum, "totalAmount" | "releasedAmount" | "milestonesTotal" | "milestonesCompleted" | "feeBps">
): TrancheBreakdown {
  const nextIndex = datum.milestonesCompleted + 1;
  if (nextIndex > datum.milestonesTotal) {
    return {
      milestoneIndex: datum.milestonesTotal,
      trancheLovelace: 0n,
      feeLovelace: 0n,
      beneficiaryPayoutLovelace: 0n,
      cumulativeReleasedLovelace: datum.releasedAmount,
      remainingLockedLovelace: datum.totalAmount - datum.releasedAmount,
      isFinalMilestone: true,
    };
  }

  const isFinal = nextIndex === datum.milestonesTotal;
  const trancheLovelace = isFinal
    ? datum.totalAmount - datum.releasedAmount
    : datum.totalAmount / BigInt(datum.milestonesTotal);

  const feeLovelace = (trancheLovelace * BigInt(datum.feeBps)) / BPS_DENOMINATOR;
  const beneficiaryPayoutLovelace = trancheLovelace - feeLovelace;
  const cumulativeReleasedLovelace = datum.releasedAmount + trancheLovelace;
  const remainingLockedLovelace = datum.totalAmount - cumulativeReleasedLovelace;

  return {
    milestoneIndex: nextIndex,
    trancheLovelace,
    feeLovelace,
    beneficiaryPayoutLovelace,
    cumulativeReleasedLovelace,
    remainingLockedLovelace,
    isFinalMilestone: isFinal,
  };
}

export function buildTrancheSchedule(
  totalAmount: bigint,
  milestonesTotal: number,
  feeBps: number
): TrancheBreakdown[] {
  const schedule: TrancheBreakdown[] = [];
  let released = 0n;

  for (let i = 0; i < milestonesTotal; i++) {
    const step = calculateTranche({
      totalAmount,
      releasedAmount: released,
      milestonesTotal,
      milestonesCompleted: i,
      feeBps,
    });
    schedule.push(step);
    released = step.cumulativeReleasedLovelace;
  }

  return schedule;
}

export function computeCollectedFeesLovelace(datum: VaultDatum): bigint {
  if (datum.milestonesCompleted <= 0) return 0n;
  const schedule = buildTrancheSchedule(datum.totalAmount, datum.milestonesTotal, datum.feeBps);
  let total = 0n;
  for (let i = 0; i < Math.min(datum.milestonesCompleted, schedule.length); i++) {
    total += schedule[i].feeLovelace;
  }
  return total;
}

export function buildContinuingDatum(datum: VaultDatum): VaultDatum | null {
  const tranche = calculateTranche(datum);
  if (tranche.isFinalMilestone || tranche.trancheLovelace <= 0n) {
    return null;
  }
  return {
    ...datum,
    releasedAmount: tranche.cumulativeReleasedLovelace,
    milestonesCompleted: tranche.milestoneIndex,
  };
}

/**
 * CIP-57 / Plutus V3 JSON representation of VaultDatum (Constr 0, 9 fields).
 */
export function encodeVaultDatumJson(datum: VaultDatum): PlutusDataJson {
  return {
    constructor: 0,
    fields: [
      { bytes: datum.creator },
      { bytes: datum.beneficiary },
      { int: datum.totalAmount.toString() },
      { int: datum.releasedAmount.toString() },
      { int: datum.milestonesTotal },
      { int: datum.milestonesCompleted },
      { int: datum.deadline.toString() },
      { int: datum.feeBps },
      { bytes: datum.treasury },
    ],
  };
}

export function encodeVaultRedeemerJson(redeemer: VaultRedeemer): PlutusDataJson {
  switch (redeemer.kind) {
    case "ReleaseMilestone":
      return {
        constructor: 0,
        fields: [{ int: redeemer.milestoneIndex }],
      };
    case "RefundExpired":
      return {
        constructor: 1,
        fields: [],
      };
    case "CancelByMutualConsent":
      return {
        constructor: 2,
        fields: [],
      };
  }
}

export function encodeMintRedeemerJson(redeemer: MintRedeemer): PlutusDataJson {
  switch (redeemer.kind) {
    case "MintVaultShares":
      return {
        constructor: 0,
        fields: [{ bytes: redeemer.vaultIdHex }, { int: redeemer.amount.toString() }],
      };
    case "BurnVaultShares":
      return {
        constructor: 1,
        fields: [],
      };
  }
}

function readBytesField(field: unknown): string | null {
  if (!field || typeof field !== "object") return null;
  const bytes = (field as { bytes?: unknown }).bytes;
  return typeof bytes === "string" ? bytes.toLowerCase() : null;
}

function readBigIntField(field: unknown): bigint | null {
  if (!field || typeof field !== "object") return null;
  const val = (field as { int?: unknown }).int;
  if (typeof val === "number" && Number.isFinite(val)) return BigInt(Math.trunc(val));
  if (typeof val === "string" && /^-?\d+$/.test(val)) return BigInt(val);
  return null;
}

/**
 * Parses a Koios/Blockfrost decoded inline_datum JSON object into a VaultDatum.
 */
export function decodeVaultDatumJson(raw: unknown): VaultDatum | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { constructor?: unknown; fields?: unknown };
  if (obj.constructor !== 0 || !Array.isArray(obj.fields) || obj.fields.length !== 9) {
    return null;
  }

  const creator = readBytesField(obj.fields[0]);
  const beneficiary = readBytesField(obj.fields[1]);
  const totalAmount = readBigIntField(obj.fields[2]);
  const releasedAmount = readBigIntField(obj.fields[3]);
  const milestonesTotal = readBigIntField(obj.fields[4]);
  const milestonesCompleted = readBigIntField(obj.fields[5]);
  const deadline = readBigIntField(obj.fields[6]);
  const feeBps = readBigIntField(obj.fields[7]);
  const treasury = readBytesField(obj.fields[8]);

  if (
    !creator ||
    !beneficiary ||
    !treasury ||
    totalAmount === null ||
    releasedAmount === null ||
    milestonesTotal === null ||
    milestonesCompleted === null ||
    deadline === null ||
    feeBps === null
  ) {
    return null;
  }

  return {
    creator,
    beneficiary,
    totalAmount,
    releasedAmount,
    milestonesTotal: Number(milestonesTotal),
    milestonesCompleted: Number(milestonesCompleted),
    deadline,
    feeBps: Number(feeBps),
    treasury,
  };
}

export function deriveVaultStatus(datum: VaultDatum, nowMs: number = Date.now()): VaultStatus {
  if (datum.milestonesCompleted >= datum.milestonesTotal) {
    return "completed";
  }
  if (BigInt(nowMs) > datum.deadline) {
    return "expired";
  }
  return "active";
}

export function formatAda(lovelace: bigint, fractionDigits = 2): string {
  const negative = lovelace < 0n;
  const abs = negative ? -lovelace : lovelace;
  const whole = abs / LOVELACE_PER_ADA;
  const frac = abs % LOVELACE_PER_ADA;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  if (fractionDigits <= 0) {
    return `${negative ? "-" : ""}${wholeFormatted}`;
  }

  const fracPadded = frac.toString().padStart(6, "0").slice(0, fractionDigits);
  return `${negative ? "-" : ""}${wholeFormatted}.${fracPadded}`;
}

export function formatLovelace(lovelace: bigint): string {
  return lovelace.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function adaInputToLovelace(adaStr: string): bigint | null {
  const cleaned = adaStr.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const fracPadded = frac.padEnd(6, "0");
  return BigInt(whole) * LOVELACE_PER_ADA + BigInt(fracPadded);
}

export function utf8ToHex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function truncateHash(value: string, head = 10, tail = 8): string {
  if (!value) return "—";
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

// Pure-TS Bech32 decoder/encoder for Shelley addr_test1... <-> hex <-> 28-byte VKH without WASM.
const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function bech32Polymod(values: number[]): number {
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((b >>> i) & 1) chk ^= gen[i];
    }
  }
  return chk;
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >>> 5);
  ret.push(0);
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31);
  return ret;
}

function convertBits(data: number[], fromBits: number, toBits: number, pad: boolean): number[] | null {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  for (const value of data) {
    if (value < 0 || value >>> fromBits !== 0) return null;
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) ret.push((acc << (toBits - bits)) & maxv);
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null;
  }
  return ret;
}

export function decodeBech32ToBytes(addr: string): { hrp: string; bytes: Uint8Array } | null {
  const lowered = addr.trim().toLowerCase();
  const sep = lowered.lastIndexOf("1");
  if (sep < 1 || sep + 7 > lowered.length) return null;
  const hrp = lowered.slice(0, sep);
  const dataPart = lowered.slice(sep + 1);
  const values: number[] = [];

  for (let i = 0; i < dataPart.length; i++) {
    const idx = BECH32_CHARSET.indexOf(dataPart[i]);
    if (idx === -1) return null;
    values.push(idx);
  }

  if (bech32Polymod([...bech32HrpExpand(hrp), ...values]) !== 1) return null;
  const payload5Bit = values.slice(0, -6);
  const bytesArr = convertBits(payload5Bit, 5, 8, false);
  if (!bytesArr) return null;

  return { hrp, bytes: Uint8Array.from(bytesArr) };
}

export function encodeBytesToBech32(hrp: string, bytes: Uint8Array): string {
  const words = convertBits(Array.from(bytes), 8, 5, true);
  if (!words) return "";
  const values = [...bech32HrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0];
  const polymod = bech32Polymod(values) ^ 1;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) {
    checksum.push((polymod >>> (5 * (5 - i))) & 31);
  }
  const combined = [...words, ...checksum];
  return `${hrp}1${combined.map((v) => BECH32_CHARSET[v]).join("")}`;
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Extracts a 28-byte (56-hex) VerificationKeyHash from either:
 * - A raw 56-character hex VKH
 * - A Shelley Preprod/Mainnet Bech32 address (addr_test1... / addr1...)
 * - A raw hex Shelley address returned by CIP-30 (bytes 1..29)
 */
export function extractPaymentVkh(input: string): { vkh: string; format: "vkh" | "bech32" | "hex-address" } | null {
  const trimmed = input.trim();
  if (/^[0-9a-fA-F]{56}$/.test(trimmed)) {
    return { vkh: trimmed.toLowerCase(), format: "vkh" };
  }

  if (trimmed.startsWith("addr_test1") || trimmed.startsWith("addr1")) {
    const decoded = decodeBech32ToBytes(trimmed);
    if (!decoded || decoded.bytes.length < 29) return null;
    const paymentCredential = decoded.bytes.slice(1, 29);
    return { vkh: bytesToHex(paymentCredential), format: "bech32" };
  }

  if (/^[0-9a-fA-F]{58,}$/.test(trimmed)) {
    const bytes = hexToBytes(trimmed);
    if (!bytes || bytes.length < 29) return null;
    return { vkh: bytesToHex(bytes.slice(1, 29)), format: "hex-address" };
  }

  return null;
}

export function hexAddressToBech32(hexAddr: string, networkId: number): string {
  const bytes = hexToBytes(hexAddr);
  if (!bytes || bytes.length < 29) return hexAddr;
  const hrp = networkId === 1 ? "addr" : "addr_test";
  return encodeBytesToBech32(hrp, bytes);
}
