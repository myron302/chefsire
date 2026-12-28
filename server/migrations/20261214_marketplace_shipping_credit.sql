-- Apply before deploying the order readers. Leave historical allocations unknown.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_credit numeric(10,2);
