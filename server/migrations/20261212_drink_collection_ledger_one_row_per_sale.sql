-- The drink collection sales ledger holds one row per SALE: checkout_session_id is unique, and that stays.
-- purchase_id was ALSO unique, which allowed one sale per purchase ever. A purchase row is one per buyer and collection and
-- is reused when a buyer whose purchase was refunded buys the collection again, so the grant of that second, paid sale
-- failed on this index after Square had taken the payment.
-- Removes a constraint; changes no rows. The runtime schema in server/routes/drinks.ts makes the same change.
DROP INDEX IF EXISTS drink_collection_sales_ledger_purchase_idx;
CREATE INDEX IF NOT EXISTS drink_collection_sales_ledger_purchase_lookup_idx
  ON drink_collection_sales_ledger(purchase_id);
