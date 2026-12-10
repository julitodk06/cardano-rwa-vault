use aiken/crypto.{VerificationKeyHash}

pub type PosixTime =
  Int

/// Canonical on-chain state for an RWA milestone vault (Constr 0, 9 fields).
pub type VaultDatum {
  creator: VerificationKeyHash,
  beneficiary: VerificationKeyHash,
  total_amount: Int,
  released_amount: Int,
  milestones_total: Int,
  milestones_completed: Int,
  deadline: PosixTime,
  fee_bps: Int,
  treasury: VerificationKeyHash,
}

pub type VaultRedeemer {
  ReleaseMilestone { milestone_index: Int }
  RefundExpired
  CancelByMutualConsent
}

pub type MintRedeemer {
  MintVaultShares { vault_id: ByteArray, amount: Int }
  BurnVaultShares
}

/// Computes lovelace released for 1-based `milestone_index`.
/// The final milestone absorbs integer-division remainder so the vault drains cleanly.
pub fn calculate_tranche(
  total_amount: Int,
  released_amount: Int,
  milestones_total: Int,
  milestone_index: Int,
) -> Int {
  if milestone_index == milestones_total {
    total_amount - released_amount
  } else {
    total_amount / milestones_total
  }
}

/// Protocol fee in lovelace using basis points (10_000 bps = 100%).
pub fn calculate_fee(tranche: Int, fee_bps: Int) -> Int {
  tranche * fee_bps / 10_000
}

/// Invariants enforced on the initial VaultDatum when vault shares are minted.
pub fn is_valid_initial_datum(datum: VaultDatum) -> Bool {
  and {
    datum.released_amount == 0,
    datum.milestones_completed == 0,
    datum.total_amount > 0,
    datum.milestones_total >= 1,
    datum.fee_bps >= 0,
    datum.fee_bps <= 1_000,
  }
}

test tranche_intermediate_and_final_remainder() {
  // 100_000_000_000 lovelace across 3 milestones: 33_333_333_333 + 33_333_333_333 + 33_333_333_334
  let t1 = calculate_tranche(100_000_000_000, 0, 3, 1)
  let t2 = calculate_tranche(100_000_000_000, t1, 3, 2)
  let t3 = calculate_tranche(100_000_000_000, t1 + t2, 3, 3)
  and {
    t1 == 33_333_333_333,
    t2 == 33_333_333_333,
    t3 == 33_333_333_334,
    t1 + t2 + t3 == 100_000_000_000,
  }
}

test fee_calculation_50_bps() {
  // 62_500 ADA tranche at 50 bps (0.50%) = 312.5 ADA = 312_500_000 lovelace
  calculate_fee(62_500_000_000, 50) == 312_500_000
}
