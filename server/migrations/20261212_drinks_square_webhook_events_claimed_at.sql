-- When a reconciler last took hold of a drinks Square webhook event. A hold older than a few minutes belongs to a process that died
-- mid-flight (it could not mark the event 'failed'), and Square's next retry of that event may reclaim it; before this column a retry of
-- such an event was acknowledged as a duplicate and the payment it carried was never granted by the webhook.
-- Additive and nullable, with no default: no existing row changes. Rows without it are aged by received_at.
-- The runtime schema in server/routes/drinks.ts makes the same change.
ALTER TABLE drink_collection_square_webhook_events ADD COLUMN IF NOT EXISTS claimed_at timestamp;
ALTER TABLE drink_bundle_square_webhook_events ADD COLUMN IF NOT EXISTS claimed_at timestamp;
