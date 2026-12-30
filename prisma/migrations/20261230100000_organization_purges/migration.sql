-- The record of a deleted organization: its id, dates and counts, no names.
-- No foreign key, so that it outlives the organization.
CREATE TABLE "public"."organization_purges" (
    "organizationId" UUID NOT NULL,
    "startedAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(6),
    "files" INTEGER NOT NULL DEFAULT 0,
    "rows" JSONB,

    CONSTRAINT "organization_purges_pkey" PRIMARY KEY ("organizationId")
);
