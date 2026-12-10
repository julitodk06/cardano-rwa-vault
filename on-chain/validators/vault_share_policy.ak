use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{PolicyId, from_asset, from_lovelace}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction, placeholder}
use helpers.{mock_input, mock_output_reference, test_policy_id}
use rwa_types.{
  BurnVaultShares, MintRedeemer, MintVaultShares, VaultDatum,
  is_valid_initial_datum,
}

/// One-shot minting policy for fractional RWA vault shares.
/// Consumes `utxo_ref` on mint and validates the initial VaultDatum locked at `vault_script_hash`.
validator vault_share_policy(
  utxo_ref: OutputReference,
  vault_script_hash: ByteArray,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, tx: Transaction) {
    let minted_tokens =
      tx.mint
        |> assets.tokens(policy_id)
        |> dict.to_pairs()

    when redeemer is {
      MintVaultShares { vault_id, amount } -> {
        let consumes_utxo =
          list.any(tx.inputs, fn(input) { input.output_reference == utxo_ref })

        let valid_mint =
          when minted_tokens is {
            [Pair(asset_name, qty)] ->
              asset_name == vault_id && qty == amount && amount > 0
            _ -> False
          }

        let valid_vault_output =
          list.any(
            tx.outputs,
            fn(output) {
              when output.address.payment_credential is {
                Script(script_hash) ->
                  if script_hash == vault_script_hash {
                    when output.datum is {
                      InlineDatum(raw_datum) -> {
                        expect vault_datum: VaultDatum = raw_datum
                        and {
                          is_valid_initial_datum(vault_datum),
                          assets.lovelace_of(output.value) >= vault_datum.total_amount,
                        }
                      }
                      _ -> False
                    }
                  } else {
                    False
                  }
                _ -> False
              }
            },
          )

        and {
          consumes_utxo,
          valid_mint,
          valid_vault_output,
        }
      }

      BurnVaultShares ->
        minted_tokens != [] && list.all(
          minted_tokens,
          fn(pair) {
            let Pair(_name, qty) = pair
            qty < 0
          },
        )
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const share_vault_hash =
  #"dd000000000000000000000000000000000000000000000000000004"

const share_vault_id = "PUERTO_NORTE_T1"

fn valid_initial_datum() -> VaultDatum {
  VaultDatum {
    creator: #"aa000000000000000000000000000000000000000000000000000001",
    beneficiary: #"bb000000000000000000000000000000000000000000000000000002",
    total_amount: 250_000_000_000,
    released_amount: 0,
    milestones_total: 4,
    milestones_completed: 0,
    deadline: 1_790_000_000_000,
    fee_bps: 50,
    treasury: #"cc000000000000000000000000000000000000000000000000000003",
  }
}

fn share_vault_output(datum: VaultDatum, lovelace: Int) -> Output {
  Output {
    address: address.from_script(share_vault_hash),
    value: from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

test success_mint_vault_shares() {
  let utxo_ref = mock_output_reference(0)
  let datum = valid_initial_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(utxo_ref)],
      outputs: [share_vault_output(datum, 250_000_000_000)],
      mint: from_asset(test_policy_id, share_vault_id, 1_000),
    }
  vault_share_policy.mint(
    utxo_ref,
    share_vault_hash,
    MintVaultShares { vault_id: share_vault_id, amount: 1_000 },
    test_policy_id,
    tx,
  )
}

test fail_mint_shares_without_oneshot_utxo() fail {
  let utxo_ref = mock_output_reference(0)
  let datum = valid_initial_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(mock_output_reference(1))],
      outputs: [share_vault_output(datum, 250_000_000_000)],
      mint: from_asset(test_policy_id, share_vault_id, 1_000),
    }
  vault_share_policy.mint(
    utxo_ref,
    share_vault_hash,
    MintVaultShares { vault_id: share_vault_id, amount: 1_000 },
    test_policy_id,
    tx,
  )
}

test fail_mint_shares_invalid_initial_datum() fail {
  let utxo_ref = mock_output_reference(0)
  let bad_datum = VaultDatum { ..valid_initial_datum(), released_amount: 100 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(utxo_ref)],
      outputs: [share_vault_output(bad_datum, 250_000_000_000)],
      mint: from_asset(test_policy_id, share_vault_id, 1_000),
    }
  vault_share_policy.mint(
    utxo_ref,
    share_vault_hash,
    MintVaultShares { vault_id: share_vault_id, amount: 1_000 },
    test_policy_id,
    tx,
  )
}

test fail_mint_shares_wrong_amount_mismatch() fail {
  let utxo_ref = mock_output_reference(0)
  let datum = valid_initial_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(utxo_ref)],
      outputs: [share_vault_output(datum, 250_000_000_000)],
      mint: from_asset(test_policy_id, share_vault_id, 2_000),
    }
  vault_share_policy.mint(
    utxo_ref,
    share_vault_hash,
    MintVaultShares { vault_id: share_vault_id, amount: 1_000 },
    test_policy_id,
    tx,
  )
}

test success_burn_vault_shares() {
  let utxo_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      mint: from_asset(test_policy_id, share_vault_id, -250),
    }
  vault_share_policy.mint(
    utxo_ref,
    share_vault_hash,
    BurnVaultShares,
    test_policy_id,
    tx,
  )
}

test fail_burn_with_positive_quantity() fail {
  let utxo_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      mint: from_asset(test_policy_id, share_vault_id, 100),
    }
  vault_share_policy.mint(
    utxo_ref,
    share_vault_hash,
    BurnVaultShares,
    test_policy_id,
    tx,
  )
}
