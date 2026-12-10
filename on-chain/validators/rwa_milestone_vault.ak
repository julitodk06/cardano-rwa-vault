use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address.{Address, VerificationKey}
use cardano/assets.{AssetName, PolicyId, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/authorization
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
  with_settings,
}
use protocol_settings
use rwa_types.{
  CancelByMutualConsent, RefundExpired, ReleaseMilestone, VaultDatum,
  VaultRedeemer, calculate_fee, calculate_tranche,
}

fn lovelace_paid_to_vkh(outputs: List<Output>, vkh: VerificationKeyHash) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output, acc) {
      when output.address.payment_credential is {
        VerificationKey(hash) ->
          if hash == vkh {
            acc + assets.lovelace_of(output.value)
          } else {
            acc
          }
        _ -> acc
      }
    },
  )
}

/// Prevents cross-UTxO double satisfaction by allowing only a single input
/// from this validator's payment credential per transaction.
fn single_own_script_input(tx: Transaction, own_address: Address) -> Bool {
  let own_cred = own_address.payment_credential
  let count =
    list.count(
      tx.inputs,
      fn(input) { input.output.address.payment_credential == own_cred },
    )
  count == 1
}

validator rwa_milestone_vault(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  spend(
    datum_opt: Option<VaultDatum>,
    redeemer: VaultRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    expect Some(own_input) =
      list.find(tx.inputs, fn(input) { input.output_reference == own_ref })
    let own_address = own_input.output.address

    expect single_own_script_input(tx, own_address)

    let creator_signed =
      authorization.is_authorized(
        VerificationKey(datum.creator),
        tx.extra_signatories,
        tx.withdrawals,
      )

    when redeemer is {
      ReleaseMilestone { milestone_index } -> {
        let settings =
          protocol_settings.read(tx, settings_policy, settings_token_name)
        let tranche =
          calculate_tranche(
            datum.total_amount,
            datum.released_amount,
            datum.milestones_total,
            milestone_index,
          )
        let fee = calculate_fee(tranche, datum.fee_bps)
        let beneficiary_payout = tranche - fee

        let payouts_ok =
          if datum.beneficiary == datum.treasury {
            lovelace_paid_to_vkh(tx.outputs, datum.beneficiary) >= tranche
          } else {
            let beneficiary_ok =
              lovelace_paid_to_vkh(tx.outputs, datum.beneficiary) >= beneficiary_payout
            let treasury_ok =
              if fee > 0 {
                lovelace_paid_to_vkh(tx.outputs, datum.treasury) >= fee
              } else {
                True
              }
            beneficiary_ok && treasury_ok
          }

        let continuity_ok =
          if milestone_index < datum.milestones_total {
            let continuing_outputs =
              list.filter(
                tx.outputs,
                fn(output) { output.address == own_address },
              )
            when continuing_outputs is {
              [continuing_output] -> {
                let new_released = datum.released_amount + tranche
                let expected_remaining = datum.total_amount - new_released
                let expected_datum =
                  VaultDatum {
                    ..datum,
                    released_amount: new_released,
                    milestones_completed: milestone_index,
                  }
                when continuing_output.datum is {
                  InlineDatum(raw_datum) -> {
                    expect next_datum: VaultDatum = raw_datum
                    and {
                      next_datum == expected_datum,
                      assets.lovelace_of(continuing_output.value) >= expected_remaining,
                    }
                  }
                  _ -> False
                }
              }
              _ -> False
            }
          } else {
            True
          }

        and {
          !settings.pause_protocol,
          creator_signed,
          datum.milestones_total >= 1,
          datum.fee_bps >= 0,
          datum.fee_bps <= 1_000,
          milestone_index == datum.milestones_completed + 1,
          milestone_index <= datum.milestones_total,
          tranche > 0,
          payouts_ok,
          continuity_ok,
        }
      }

      RefundExpired -> {
        let remaining = datum.total_amount - datum.released_amount
        and {
          creator_signed,
          interval.is_entirely_after(tx.validity_range, datum.deadline),
          remaining > 0,
          lovelace_paid_to_vkh(tx.outputs, datum.creator) >= remaining,
        }
      }

      CancelByMutualConsent -> {
        let beneficiary_signed =
          authorization.is_authorized(
            VerificationKey(datum.beneficiary),
            tx.extra_signatories,
            tx.withdrawals,
          )
        let remaining = datum.total_amount - datum.released_amount
        and {
          creator_signed,
          beneficiary_signed,
          remaining > 0,
          lovelace_paid_to_vkh(tx.outputs, datum.creator) >= remaining,
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const sponsor_vkh =
  #"aa000000000000000000000000000000000000000000000000000001"

const developer_vkh =
  #"bb000000000000000000000000000000000000000000000000000002"

const treasury_vkh =
  #"cc000000000000000000000000000000000000000000000000000003"

const vault_script_hash =
  #"dd000000000000000000000000000000000000000000000000000004"

const vault_deadline = 1_790_000_000_000

fn puerto_norte_datum() -> VaultDatum {
  VaultDatum {
    creator: sponsor_vkh,
    beneficiary: developer_vkh,
    total_amount: 250_000_000_000,
    released_amount: 0,
    milestones_total: 4,
    milestones_completed: 0,
    deadline: vault_deadline,
    fee_bps: 50,
    treasury: treasury_vkh,
  }
}

fn vkh_output(vkh: VerificationKeyHash, lovelace: Int) -> Output {
  Output {
    address: address.from_verification_key(vkh),
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn vault_output(datum: VaultDatum, lovelace: Int) -> Output {
  Output {
    address: address.from_script(vault_script_hash),
    value: from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn vault_input(index: Int, datum: VaultDatum, lovelace: Int) -> Input {
  Input {
    output_reference: mock_output_reference(index),
    output: vault_output(datum, lovelace),
  }
}

fn run_vault(
  datum: VaultDatum,
  redeemer: VaultRedeemer,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  rwa_milestone_vault.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    redeemer,
    own_ref,
    tx,
  )
}

test success_release_intermediate_milestone() {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  // Tranche 1 of 4: 62_500 ADA; fee (50 bps) = 312.5 ADA; net = 62_187.5 ADA
  let next_datum =
    VaultDatum { ..datum, released_amount: 62_500_000_000, milestones_completed: 1 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [
        vkh_output(developer_vkh, 62_187_500_000),
        vkh_output(treasury_vkh, 312_500_000),
        vault_output(next_datum, 187_500_000_000),
      ],
      extra_signatories: [sponsor_vkh],
    }
      |> with_settings(False)
  run_vault(datum, ReleaseMilestone { milestone_index: 1 }, own_ref, tx)
}

test success_release_final_milestone_absorbs_remainder() {
  // Parque Solar Cuyo: 100_000 ADA over 3 milestones; final tranche absorbs 1 lovelace remainder
  let datum =
    VaultDatum {
      creator: sponsor_vkh,
      beneficiary: developer_vkh,
      total_amount: 100_000_000_000,
      released_amount: 66_666_666_666,
      milestones_total: 3,
      milestones_completed: 2,
      deadline: vault_deadline,
      fee_bps: 50,
      treasury: treasury_vkh,
    }
  let own_ref = mock_output_reference(0)
  // Final tranche = 33_333_333_334; fee = 166_666_666; net = 33_166_666_668
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 33_333_333_334)],
      outputs: [
        vkh_output(developer_vkh, 33_166_666_668),
        vkh_output(treasury_vkh, 166_666_666),
      ],
      extra_signatories: [sponsor_vkh],
    }
      |> with_settings(False)
  run_vault(datum, ReleaseMilestone { milestone_index: 3 }, own_ref, tx)
}

test fail_release_double_satisfaction_two_vault_inputs() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let next_datum =
    VaultDatum { ..datum, released_amount: 62_500_000_000, milestones_completed: 1 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        vault_input(0, datum, 250_000_000_000),
        vault_input(1, datum, 250_000_000_000),
      ],
      outputs: [
        vkh_output(developer_vkh, 62_187_500_000),
        vkh_output(treasury_vkh, 312_500_000),
        vault_output(next_datum, 187_500_000_000),
      ],
      extra_signatories: [sponsor_vkh],
    }
      |> with_settings(False)
  run_vault(datum, ReleaseMilestone { milestone_index: 1 }, own_ref, tx)
}

test fail_release_invalid_signature() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let next_datum =
    VaultDatum { ..datum, released_amount: 62_500_000_000, milestones_completed: 1 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [
        vkh_output(developer_vkh, 62_187_500_000),
        vkh_output(treasury_vkh, 312_500_000),
        vault_output(next_datum, 187_500_000_000),
      ],
      extra_signatories: [developer_vkh],
    }
      |> with_settings(False)
  run_vault(datum, ReleaseMilestone { milestone_index: 1 }, own_ref, tx)
}

test fail_release_tampered_continuing_datum() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  // Attacker lowers fee_bps from 50 to 0 in continuing datum
  let tampered_datum =
    VaultDatum {
      ..datum,
      released_amount: 62_500_000_000,
      milestones_completed: 1,
      fee_bps: 0,
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [
        vkh_output(developer_vkh, 62_187_500_000),
        vkh_output(treasury_vkh, 312_500_000),
        vault_output(tampered_datum, 187_500_000_000),
      ],
      extra_signatories: [sponsor_vkh],
    }
      |> with_settings(False)
  run_vault(datum, ReleaseMilestone { milestone_index: 1 }, own_ref, tx)
}

test fail_release_out_of_order_milestone() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let next_datum =
    VaultDatum { ..datum, released_amount: 62_500_000_000, milestones_completed: 2 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [
        vkh_output(developer_vkh, 62_187_500_000),
        vkh_output(treasury_vkh, 312_500_000),
        vault_output(next_datum, 187_500_000_000),
      ],
      extra_signatories: [sponsor_vkh],
    }
      |> with_settings(False)
  run_vault(datum, ReleaseMilestone { milestone_index: 2 }, own_ref, tx)
}

test fail_release_when_protocol_paused() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let next_datum =
    VaultDatum { ..datum, released_amount: 62_500_000_000, milestones_completed: 1 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [
        vkh_output(developer_vkh, 62_187_500_000),
        vkh_output(treasury_vkh, 312_500_000),
        vault_output(next_datum, 187_500_000_000),
      ],
      extra_signatories: [sponsor_vkh],
    }
      |> with_settings(True)
  run_vault(datum, ReleaseMilestone { milestone_index: 1 }, own_ref, tx)
}

test success_refund_after_deadline() {
  let datum =
    VaultDatum {
      ..puerto_norte_datum(),
      released_amount: 62_500_000_000,
      milestones_completed: 1,
    }
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 187_500_000_000)],
      outputs: [vkh_output(sponsor_vkh, 187_500_000_000)],
      validity_range: interval.entirely_after(vault_deadline),
      extra_signatories: [sponsor_vkh],
    }
  run_vault(datum, RefundExpired, own_ref, tx)
}

test fail_refund_before_deadline() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [vkh_output(sponsor_vkh, 250_000_000_000)],
      validity_range: interval.before(vault_deadline),
      extra_signatories: [sponsor_vkh],
    }
  run_vault(datum, RefundExpired, own_ref, tx)
}

test success_cancel_by_mutual_consent() {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [vkh_output(sponsor_vkh, 250_000_000_000)],
      extra_signatories: [sponsor_vkh, developer_vkh],
    }
  run_vault(datum, CancelByMutualConsent, own_ref, tx)
}

test fail_cancel_missing_beneficiary_signature() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [vkh_output(sponsor_vkh, 250_000_000_000)],
      extra_signatories: [sponsor_vkh],
    }
  run_vault(datum, CancelByMutualConsent, own_ref, tx)
}

test fail_cancel_missing_creator_signature() fail {
  let datum = puerto_norte_datum()
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(0, datum, 250_000_000_000)],
      outputs: [vkh_output(sponsor_vkh, 250_000_000_000)],
      extra_signatories: [developer_vkh],
    }
  run_vault(datum, CancelByMutualConsent, own_ref, tx)
}
