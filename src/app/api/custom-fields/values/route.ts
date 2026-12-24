import { NextRequest, NextResponse } from "next/server";
import {
  hasEffectivePermission,
  requireApiAuth,
  requireEffectivePermission,
  requireFeature,
  requireNotDemoMode,
  requireWritableOrg,
  type AuthUser,
} from "@/lib/api-auth";
import {
  CUSTOM_FIELDS_EDITABLE_HEADER,
  editableHeaderValue,
} from "@/lib/custom-fields-editable";
import { getEffectiveEntitlements } from "@/lib/entitlements";
import { allowsFeature } from "@/lib/entitlements-shared";
import { apiErrorResponse, ForbiddenError } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { verifyEntityOrgOwnership } from "@/lib/organization-context";
import {
  customFieldValuesSchema,
  isGuid,
  validateBody,
} from "@/lib/validation";

/** Permission prefix of each record type that can carry custom fields. */
const PERMISSION_PREFIX = {
  asset: "asset",
  accessory: "accessory",
  consumable: "consumable",
  licence: "license",
  component: "component",
} as const;

/**
 * Values belong to their record: changing them needs the right to edit it.
 * The create forms save values right after creating the record, so the create
 * right is enough as long as the record has no values yet. Returns whether the
 * caller may overwrite values, throws when they may not write at all.
 */
async function requireValueWriteAccess(
  user: AuthUser,
  entityType: keyof typeof PERMISSION_PREFIX,
  entityId: string,
): Promise<{ mayOverwrite: boolean }> {
  const prefix = PERMISSION_PREFIX[entityType];
  if (await hasEffectivePermission(user, `${prefix}:edit`)) {
    return { mayOverwrite: true };
  }
  if (
    (await hasEffectivePermission(user, `${prefix}:create`)) &&
    (await prisma.custom_field_values.count({ where: { entityId } })) === 0
  ) {
    return { mayOverwrite: false };
  }
  throw new ForbiddenError(
    "insufficient_permission",
    "Insufficient permissions",
  );
}

/**
 * True when the user's organization may still write custom field values. Uses
 * the entitlements loaded with the user; only a user object without them
 * falls back to a read by organization id.
 */
async function canEditCustomFields(user: AuthUser): Promise<boolean> {
  const entitlements =
    user.entitlements ??
    (await getEffectiveEntitlements(user.organizationId ?? null));
  return allowsFeature(entitlements, "custom_fields");
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireApiAuth();

    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get("entityType");
    const entityId = searchParams.get("entityId");

    if (!entityType || !entityId) {
      return NextResponse.json(
        { error: "entityType and entityId are required" },
        { status: 400 },
      );
    }

    // Reading needs a right on the record type; the forms that create a record
    // load the field list before the record exists.
    if (Object.hasOwn(PERMISSION_PREFIX, entityType)) {
      const prefix =
        PERMISSION_PREFIX[entityType as keyof typeof PERMISSION_PREFIX];
      await requireEffectivePermission(
        user,
        `${prefix}:view`,
        `${prefix}:create`,
        `${prefix}:edit`,
      );
    }

    // Existing values stay readable after a revocation. The header tells the
    // form section to render them without inputs.
    const editableHeaders = {
      [CUSTOM_FIELDS_EDITABLE_HEADER]: editableHeaderValue(
        await canEditCustomFields(user),
      ),
    };

    // A user without an organization owns no entities and no definitions.
    // Never pass an undefined organizationId to Prisma: it would drop the
    // filter and match every org.
    const orgId = user.organizationId;
    if (!orgId) return NextResponse.json([], { headers: editableHeaders });

    // Verify entity belongs to user's organization
    const entityOwned = await verifyEntityOrgOwnership(
      entityType,
      entityId,
      orgId,
    );
    if (!entityOwned) {
      return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    }

    const definitions = await prisma.custom_field_definitions.findMany({
      where: {
        entityType,
        isActive: true,
        organizationId: orgId,
      },
      orderBy: { displayOrder: "asc" },
    });

    const values = await prisma.custom_field_values.findMany({
      where: { entityId },
    });

    const valueMap = new Map(values.map((v) => [v.fieldId, v.value]));

    const result = definitions.map((def) => ({
      id: def.id,
      name: def.name,
      fieldType: def.fieldType,
      options: def.options,
      isRequired: def.isRequired,
      displayOrder: def.displayOrder,
      value: valueMap.get(def.id) ?? null,
    }));

    return NextResponse.json(result, { headers: editableHeaders });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json(
      { error: "Failed to fetch custom field values" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();
    await requireWritableOrg(user);
    await requireFeature(user, "custom_fields");

    const orgId = user.organizationId;
    if (!orgId) {
      return NextResponse.json(
        { error: "An organization is required to save custom field values" },
        { status: 403 },
      );
    }

    const data = validateBody(customFieldValuesSchema, await request.json());
    if (data instanceof NextResponse) return data;
    const { entityId, entityType, values } = data;

    // Verify entity belongs to user's organization
    const entityOwned = await verifyEntityOrgOwnership(
      entityType,
      entityId,
      orgId,
    );
    if (!entityOwned) {
      return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    }
    const { mayOverwrite } = await requireValueWriteAccess(
      user,
      entityType,
      entityId,
    );

    // Every field must be an active definition of this organization for this
    // entity type. The request is all-or-nothing: one unknown field rejects it.
    const fieldIds = Object.keys(values);
    const wellFormed = fieldIds.filter(isGuid);
    const fields =
      wellFormed.length > 0
        ? await prisma.custom_field_definitions.findMany({
            where: {
              id: { in: wellFormed },
              organizationId: orgId,
              entityType,
              isActive: true,
            },
            select: { id: true },
          })
        : [];
    const allowed = new Set(fields.map((f) => f.id));
    const foreign = fieldIds.filter((id) => !allowed.has(id));
    if (foreign.length > 0) {
      return NextResponse.json(
        { error: "Unknown custom fields", fieldIds: foreign },
        { status: 400 },
      );
    }

    let count = 0;

    for (const fieldId of fieldIds) {
      const value = values[fieldId];

      await prisma.custom_field_values.upsert({
        where: {
          fieldId_entityId: {
            fieldId,
            entityId,
          },
        },
        create: {
          fieldId,
          entityId,
          value,
          updatedAt: new Date(),
        },
        // An empty update keeps a value that someone saved in the meantime.
        update: mayOverwrite ? { value, updatedAt: new Date() } : {},
      });

      count++;
    }

    return NextResponse.json({ success: true, count });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json(
      { error: "Failed to save custom field values" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
