-- Keep every team's address working once the plain token is gone: make sure
-- token_hash is the SHA-256 of the token before dropping the token.
UPDATE "email_intake" SET "token_hash" = encode(sha256(convert_to("token", 'UTF8')), 'hex') WHERE "token_hash" IS DISTINCT FROM encode(sha256(convert_to("token", 'UTF8')), 'hex');--> statement-breakpoint
ALTER TABLE "email_intake" DROP COLUMN "token";
