-- Access tokens ended before their expiry by signing out. POST /api/auth/logout records the signed-out token's jti here, and every
-- authenticated request (HTTP and socket) refuses a token whose jti is listed, so a copy of a signed-out token stops working at once.
-- A row is purged once the token it names would have expired anyway. New and empty: no existing row changes.
-- The runtime schema in server/lib/auth-token-revocation.ts makes the same change, and the Drizzle declaration is in
-- shared/schema/domains/users-auth.ts.
CREATE TABLE IF NOT EXISTS auth_token_revocations (
  jti varchar(64) PRIMARY KEY,
  user_id varchar NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  revoked_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_token_revocations_expires_at_idx ON auth_token_revocations (expires_at);
