# Briana's Baby Squares

Live at **<https://squares.kashx.io>**

A squares game for guessing the details of Briana's birth. Static page on S3
behind CloudFront, one Lambda API, one DynamoDB table. Everything is Terraform.

## Runbook

### The admin panel

Open the site with the admin fragment appended:

```
https://squares.kashx.io/#admin=<admin_key>
```

The key lives in `infra/terraform.tfvars` and in Terraform state. Retrieve it any
time with:

```bash
cd infra && terraform output -raw admin_url
```

The fragment is stripped from the URL bar the moment the page loads, and the key
is never written to browser storage — so a refresh means pasting the link again.
That is deliberate. **Do not open the admin link while sharing your screen.**

The panel gives you three things:

1. **Mark paid.** Only picks you tick as paid count toward the pot. Reconcile
   against your Venmo activity — a player ticking "I'm sending $5" is a promise,
   not a payment.
2. **Publish results.** Enter the real hour (0–23), weight in pounds, and length
   in inches, then Publish. Winners and payouts appear publicly and immediately.
   Leave a field blank to leave that game unpublished; submitting an empty form
   un-publishes everything, which is the undo.
3. **Delete any pick** — works even after the lock.

### The lock

Picks freeze at **2026-08-07T05:00:00Z** (Friday 12:00 AM US Central, i.e. the
end of Thursday). Enforced server-side in the Lambda on every write; the
countdown on the page is decoration. After the lock nobody can add or remove a
pick — only you, via the admin panel.

To move the deadline:

```bash
cd infra && terraform apply -var 'lock_at=2026-08-08T05:00:00Z'
```

### Payout rules

- $5 per square. Free picks are welcome and win nothing.
- 10% of the pot goes to diapers.
- The remainder splits evenly across the games that have at least one paid
  winner, and each game's share splits evenly among its paid winners.
- If nobody claimed the winning square, the closest square takes it; ties split.
- Rounding leftovers stay in the diaper fund, so the books always balance.

## Development

```bash
cd lambda && npm test        # scoring and payout rules, 14 tests
```

All game logic lives in `lambda/scoring.mjs` and is pure — no AWS, no I/O. The
handler in `lambda/index.mjs` only does routing, validation, and DynamoDB.

## Deploying a change

```bash
cd infra && terraform apply
```

`index.html` is uploaded with a 60-second cache lifetime, so an edit reaches
everyone within a minute without a CloudFront invalidation. Editing anything
under `lambda/` re-zips and redeploys the function automatically.

## Layout

```
site/index.html        the whole front end — vanilla JS, no build step
site/venmo-qr.png      generated from https://venmo.com/u/tannerbeau
lambda/scoring.mjs     boards, winner selection, payout math (pure, tested)
lambda/index.mjs       HTTP routing, validation, DynamoDB
lambda/test/           node:test suite
infra/                 Terraform for the entire stack
docs/superpowers/specs/  design document
```

## Teardown

After the dust settles:

```bash
cd infra && terraform destroy
```

That removes the bucket, distribution, DNS records, Lambda, and **the picks
table with every guess in it**. Export anything you want to keep first:

```bash
aws dynamodb scan --table-name baby-squares-picks > picks-backup.json
```

## Cost

Pennies. DynamoDB is on-demand, Lambda will see a few thousand invocations, and
CloudFront is on PriceClass_100. The largest line item is the $0.50/month
CloudFront minimum-ish traffic charge, if that.

## Notes and limits

- **Ownership is a browser token.** A random id in `localStorage` scopes deletes
  to the device that made the pick. Clearing browser data orphans a pick — the
  guest can no longer delete it, but you can. This stops accidents, not a
  determined attacker. That felt like the right trade for a family game.
- **There is no login and no rate limit beyond 60 picks per browser token.** The
  URL is effectively the password. Fine for a shared-with-family link.
- Terraform state is local, at `infra/terraform.tfstate`. Don't lose it, or the
  next `apply` will try to rebuild everything. Back it up alongside the tfvars.
