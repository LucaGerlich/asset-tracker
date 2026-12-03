-- Scope label templates to organizations.
--
-- Until now the table was global: every organization saw, edited, deleted and
-- printed with every other organization's templates, and a new default replaced
-- the default of all of them. The table gains a nullable "organizationId"
-- (FK, ON DELETE CASCADE) like the other org-scoped models.
--
-- Backfill (everything between the BACKFILL markers, run as one DO block):
--   * 0 organizations: nothing to assign, rows stay NULL.
--   * otherwise: every existing template is copied once per organization (new
--     id, same values including "isDefault", timestamps kept) and the original
--     rows without an organization are deleted. Each organization therefore
--     starts with the same templates and the same default it saw before.
--
-- The column stays nullable so leftover NULL rows can never fail "migrate deploy".

ALTER TABLE "public"."label_templates" ADD COLUMN "organizationId" UUID;

-- BACKFILL START
DO $$
DECLARE
	org_count INTEGER;
BEGIN
	SELECT count(*) INTO org_count FROM "public"."organizations";

	IF org_count = 0 THEN
		RAISE NOTICE 'No organizations: label templates stay unscoped';
		RETURN;
	END IF;

	INSERT INTO "public"."label_templates"
		("id", "name", "width", "height", "layout", "includeQR", "includeLogo", "fields", "isDefault", "createdAt", "updatedAt", "organizationId")
	SELECT gen_random_uuid(), t."name", t."width", t."height", t."layout", t."includeQR", t."includeLogo",
			t."fields", t."isDefault", t."createdAt", t."updatedAt", o."id"
		FROM "public"."label_templates" t
		CROSS JOIN "public"."organizations" o
		WHERE t."organizationId" IS NULL;

	DELETE FROM "public"."label_templates" WHERE "organizationId" IS NULL;
END $$;
-- BACKFILL END

ALTER TABLE "public"."label_templates" ADD CONSTRAINT "label_templates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "public"."organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "label_templates_organizationId_idx" ON "public"."label_templates"("organizationId");
