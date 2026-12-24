import { AUDIT_ACTIONS, createAuditLogWithDiff } from "@/lib/audit-log";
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
import {
  CUSTOM_FIELD_PERMISSION,
  canEditCustomFields,
  getCustomFields,
  isCustomFieldEntity,
  saveCustomFields,
  type CustomFieldEntity,
} from "@/lib/custom-fields";
import { apiErrorResponse, ForbiddenError } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { verifyEntityOrgOwnership } from "@/lib/organization-context";
import {
  customFieldValuesSchema,
  isGuid,
  validateBody,
} from "@/lib/validation";

/**
 * Values belong to their record: changing them needs the right to edit it.
 * The create forms save values right after creating the record, so the create
 * right is enough as long as the record has no values yet. Returns whether the
 * caller may overwrite values, throws when they may not write at all.
 */
async function requireValueWriteAccess(
  user: AuthUser,
  entityType: CustomFieldEntity,
  entityId: string,
): Promise<{ mayOverwrite: boolean }> {
  const prefix = CUSTOM_FIELD_PERMISSION[entityType];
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

export async function GET(request: NextRequest) {
  try {
    const user = await requireApiAuth();

    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get("entityType");
    const entityId = searchParams.get("entityId");

    if (!isCustomFieldEntity(entityType)) {
      return NextResponse.json(
        { error: "A known entityType is required" },
        { status: 400 },
      );
    }

    // Without a record the answer is only the field list, which the create
    // forms need as much as the search. Stored values need the view right.
    const prefix = CUSTOM_FIELD_PERMISSION[entityType];
    if (entityId) {
      await requireEffectivePermission(user, `${prefix}:view`);
    } else {
      await requireEffectivePermission(
        user,
        `${prefix}:view`,
        `${prefix}:create`,
      );
    }

    // Existing values stay readable after a revocation. The header tells the
    // form section to render them without inputs.
    const editableHeaders = {
      [CUSTOM_FIELDS_EDITABLE_HEADER]: editableHeaderValue(
        await canEditCustomFields(user),
      ),
    };

    // A user without an organization owns no records and no definitions.
    const orgId = user.organizationId;
    if (!orgId) return NextResponse.json([], { headers: editableHeaders });

    if (
      entityId &&
      !(await verifyEntityOrgOwnership(entityType, entityId, orgId))
    ) {
      return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    }

    return NextResponse.json(
      await getCustomFields(orgId, entityType, entityId),
      { headers: editableHeaders },
    );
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

    // All-or-nothing too for a value that does not fit its field.
    const changes = await prisma.$transaction((tx) =>
      saveCustomFields(tx, {
        orgId,
        entityType,
        entityId,
        values,
        requireAll: false,
        overwrite: mayOverwrite,
      }),
    );
    if (changes.length > 0) {
      await createAuditLogWithDiff({
        userId: user.id ?? null,
        action: AUDIT_ACTIONS.UPDATE,
        // The audit log names a licence "license".
        entity: entityType === "licence" ? "license" : entityType,
        entityId,
        before: {},
        after: {},
        customFields: changes,
      });
    }
    return NextResponse.json({ success: true, count: fieldIds.length });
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
