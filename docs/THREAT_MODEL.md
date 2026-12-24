# Threat model

The asset is the treasury's USDC. The property we want: **money only goes to an
address its recipient signed for and the approvers saw.**

## Attacks on a person's destination

| Attack | What happens | Test |
|---|---|---|
| Finance is tricked into paying a "new wallet" | `propose` takes people and amounts, never addresses. Only the person's signature sets a destination. | `only_the_owner_can_set_a_destination` |
| Recipient's key is stolen, destination changed | The change waits for the cooldown and is public. Payroll keeps using the old destination. The owner can cancel. | `change_waits_for_cooldown`, `a_pending_change_does_not_hold_the_line` |
| Thief deletes the entry and registers a "first" one | Registering after a delete waits for the same cooldown. | `delete_then_register_still_waits_for_the_cooldown` |
| Any mix of changes, cancels and deletes, over time | No order of steps skips the cooldown. | `no_history_lets_a_change_skip_the_cooldown` (random) |
| Waiting until the network archives an old entry | An archived entry still counts. The network restores it before a call can use it. | `an_archived_entry_still_counts` |
| Nobody cancels the thief's change in time | The new address counts, but the app marks it as new on the next payroll, before anyone approves it. It compares with the last ten runs. | `web/test/moved.test.ts` |
| Destination changes between approval and payment | The line is Held, nothing is sent, the rest is paid. | `holds_a_line_whose_destination_changed_after_approval`, `deleting_and_registering_again_holds_the_line` |

## Attacks on signatures from Ethereum accounts

| Attack | What happens | Test |
|---|---|---|
| Someone else signs, or the request is altered after signing | The contract writes the text itself from the request and recovers the signer. Any difference gives another signer, which is refused. | `nobody_can_sign_for_someone_else_or_alter_a_request` |
| An old signature is sent again | Each text carries a request number that works once. | `a_signed_text_works_once` |
| A signature is kept for later | It expires at the time written in the text, at most a day ahead. | `a_signed_text_expires_and_cannot_be_dated_far_ahead` |
| A signature is taken to another registry or network | The text names the registry's address, which is different on every network. | `a_signature_is_good_for_one_registry_only` |
| A bad server gives the app a different text to sign | The app writes the text too, and refuses to ask for a signature if they differ. | `web/test/signed.test.ts` |
| A fake website asks a person to sign | The wallet shows what will happen in plain words, with the address and the chain. If they sign anyway, a change still waits for the cooldown. A first registration does not. | `the_text_says_what_will_happen` |

## Attacks on the treasury

| Attack | What happens | Test |
|---|---|---|
| One approver goes rogue | Needs `threshold` approvals. Any approver can cancel or pause. | `needs_threshold_approvals`, `pause_stops_execution_until_admin_resumes` |
| The admin's key is stolen, to swap the approvers or the code | Every admin change waits out a delay in public. Enough approvers can object and drop it, even when the thief also holds one approver key too few to pay. | `admin_changes_wait_out_the_delay`, `new_code_waits_and_approvers_can_stop_it`, `the_honest_approvers_can_always_stop_a_change` |
| The admin's key is stolen, to freeze the money | Only approvers can pause. They can keep paying, and pay the balance out to a new treasury. | `only_approvers_can_pause` |
| A removed approver's old approvals | They stop counting for runs that have not started. | `removed_approvers_no_longer_count` |
| Enough approvers collude, or their keys are stolen | They can pay registered people, up to the per-run limit and, in any 24 hours, the daily limit. | `enforces_the_per_run_limit`, `no_24_hours_cost_more_than_the_daily_limit` |
| They start runs early and let lines fail later, to free up more of a later day's limit | A line that was not paid is given back only to the hour its run started in. | `a_line_held_days_later_does_not_raise_that_days_limit` |
| A run turns out to be wrong halfway | Any approver can cancel what is left of it. | `cancelling_a_started_run_keeps_the_rest` |
| A stranger starts two approved runs when there is money for one | The run that comes up short waits until the treasury is topped up. Nobody's line fails for want of money. | `a_started_run_waits_for_money_instead_of_failing_people` |
| A bad line is used to block payroll | It fails alone; a refused burn leaves no token allowance. | `a_refused_line_fails_alone_and_the_rest_are_paid`, `a_refused_burn_fails_alone_and_leaves_no_allowance` |
| Any mix of lines, amounts and trouble | The treasury loses exactly what the paid lines say, and pays only the addresses the approvers saw. | `random_payrolls_never_lose_or_misdirect_money` (random) |
| A stranger calls `execute` | Allowed and harmless: what is paid and where was fixed by the approvers. | `executes_large_runs_in_chunks` |
| Circle's forwarder does not deliver | The attested message is public and anyone can submit it; it can only mint to the recipient. The app offers this after two minutes. | `web/test/testnet.e2e.ts` checks the call encoding |

## What you still have to trust

- **The approvers noticing.** If nobody objects within the delay, the admin's change takes
  effect, and new code can do anything. The demo waits 10 minutes; use a day or more for real
  money, and a multisig account as the admin.
- **The person noticing.** If a key is stolen and nobody cancels within the cooldown, the new
  destination becomes valid. The same times apply.
- **The first registration.** Rollcall proves that the holder of an account chose a
  destination. It does not prove that the account belongs to your employee. Get the account
  from them in person or over a channel you trust.
- **Circle**, for USDC and for CCTP attestations.

Keys can also get lost:

- **An approver's.** If every approver has to approve, one who refuses stops all payments, and
  can object to being replaced. Ask for fewer approvals than there are approvers, 2 of 3 for
  example. The app says so when you create a treasury.
- **The admin's.** Payroll goes on, but the settings stay as they are and nobody can end a pause.
  Another reason to use a multisig account.
- **A recipient's.** They can no longer change their destination. They register again with a new
  account, and finance pays that one.

A thief with a recipient's key can always delay that person's pay (by deleting the entry),
but not collect it within the cooldown. A thief with the admin's key can keep replacing the
real admin's requests, so settings may stay as they are until the approvers move the money to
a new treasury.

Not audited.
