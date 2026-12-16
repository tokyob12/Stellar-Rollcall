# Threat model

The asset is the treasury's USDC. The property we want: **money only goes to an
address its recipient signed for and the approvers saw.**

| Attack | What happens | Test |
|---|---|---|
| Finance is tricked into paying a "new wallet" | `propose` takes people and amounts, never addresses. Only the person's signature sets a destination. | `only_the_owner_can_set_a_destination` |
| Recipient's key is stolen, destination changed | The change waits for the cooldown and is public. Payroll keeps using the old destination. The owner can cancel. | `change_waits_for_cooldown`, `a_pending_change_does_not_hold_the_line` |
| Thief deletes the entry and registers a "first" one | Registering after a delete waits for the same cooldown. | `delete_then_register_still_waits_for_the_cooldown` |
| Destination changes between approval and payment | The line is Held, nothing is sent, the rest is paid. | `holds_a_line_whose_destination_changed_after_approval`, `deleting_and_registering_again_holds_the_line` |
| One approver goes rogue | Needs `threshold` approvals. Any approver can cancel or pause. | `needs_threshold_approvals`, `pause_stops_execution_until_admin_resumes` |
| A removed approver's old approvals | They stop counting for runs that have not started. | `removed_approvers_no_longer_count` |
| Enough approvers collude | They can pay registered people, up to the per-run and 24-hour limits. | `enforces_the_per_run_limit`, `enforces_the_daily_limit_over_a_rolling_window` |
| A bad line is used to block payroll | It fails alone; a refused burn leaves no token allowance. | `a_refused_line_fails_alone_and_the_rest_are_paid`, `a_refused_burn_fails_alone_and_leaves_no_allowance` |
| A stranger calls `execute` | Allowed and harmless: what is paid and where was fixed by the approvers. | `executes_large_runs_in_chunks` |
| Circle's forwarder does not deliver | The attested message is public and anyone can submit it; it can only mint to the recipient. The app offers this after two minutes. | `web/test/testnet.e2e.ts` checks the call encoding |

## What you still have to trust

- **The treasury's admin.** It can change approvers, limits and the contract code, with no
  delay. An admin who turns malicious can take the treasury. Use a multisig account.
- **Circle**, for USDC and for CCTP attestations.
- **The first registration.** Rollcall proves that the holder of a Stellar account chose a
  destination. It does not prove that the account belongs to your employee. Get the account
  from them in person or over a channel you trust.
- **The person noticing.** If a key is stolen and nobody cancels within the cooldown, the new
  destination becomes valid. The demo uses 10 minutes; use a day or more for real money.

A thief with a recipient's key can always delay that person's pay (by deleting the entry),
but not collect it within the cooldown.

Not audited.
