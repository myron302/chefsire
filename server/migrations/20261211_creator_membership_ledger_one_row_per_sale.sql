-- The membership sales ledger holds one row per SALE: checkout_session_id is unique, and that stays.
-- membership_id was ALSO unique, which allowed one sale per membership ever. A renewal is a second sale of the same
-- membership, so the grant of every paid renewal failed on this index after Square had taken the payment.
-- Removes a constraint; changes no rows. The runtime schema in server/routes/drinks.ts makes the same change.
DROP INDEX IF EXISTS creator_membership_sales_ledger_membership_idx;
CREATE INDEX IF NOT EXISTS creator_membership_sales_ledger_membership_lookup_idx
  ON creator_membership_sales_ledger(membership_id);
