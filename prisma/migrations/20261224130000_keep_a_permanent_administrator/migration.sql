-- Every organization keeps one active administrator without an access expiry.
-- Where there is none, the administrator whose access ends last loses the
-- expiry date and stays able to sign in.
UPDATE "public"."user"
SET "accessExpiresAt" = NULL, "change_date" = timezone('utc', now())
WHERE "userid" IN (
  SELECT DISTINCT ON (u."organizationId") u."userid"
  FROM "public"."user" u
  WHERE u."isadmin"
    AND u."isActive"
    AND u."accessExpiresAt" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "public"."user" o
      WHERE o."organizationId" IS NOT DISTINCT FROM u."organizationId"
        AND o."isadmin"
        AND o."isActive"
        AND o."accessExpiresAt" IS NULL
    )
  ORDER BY u."organizationId", u."accessExpiresAt" DESC
);
