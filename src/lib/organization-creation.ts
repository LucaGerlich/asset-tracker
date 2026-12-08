import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { notifyOrgCreated } from "@/lib/control-plane/events";
import { sendSetPasswordLink } from "@/lib/magic-link";
import { seedOrgDefaults } from "@/lib/org-defaults";
import {
  createOrganization,
  type CreateOrganizationInput,
  type OrganizationApiRow,
} from "@/lib/organizations";
import { assertCapacity } from "@/lib/tenant-limits";

export interface FirstAdminInput {
  firstname: string;
  lastname: string;
  /** Already normalised (see assertEmailAssignable). */
  email: string;
  username?: string | null;
  /** Without it the admin has no password and gets a set-password link. */
  passwordHash?: string | null;
}

export interface CreateOrganizationWithFirstAdminInput {
  organization: CreateOrganizationInput;
  admin: FirstAdminInput;
}

export interface CreatedOrganization {
  organization: OrganizationApiRow;
  adminUserId: string;
  /** `null` when no link was needed (the admin was given a password). */
  setPasswordLinkSent: boolean | null;
}

/**
 * Creates an organization together with its first admin: organization row,
 * admin user (counted as a seat under the organization lock), credential
 * account when a password hash is given, and the default lists, all in one
 * transaction.
 *
 * After the commit the control plane is told (the admin is its billing
 * contact, so it has to exist first), then an admin without a password gets a
 * set-password link. A failed mail never fails the creation; the result says
 * whether it went out so the caller can point to the forgot-password flow.
 */
export async function createOrganizationWithFirstAdmin(
  input: CreateOrganizationWithFirstAdminInput,
): Promise<CreatedOrganization> {
  const { admin } = input;

  const { organization, adminUserId } = await prisma.$transaction(
    async (tx) => {
      const created = await createOrganization(tx, input.organization);
      await assertCapacity(tx, created.id, "users");

      const user = await tx.user.create({
        data: {
          firstname: admin.firstname,
          lastname: admin.lastname,
          email: admin.email,
          username: admin.username ?? null,
          password: admin.passwordHash ?? null,
          isadmin: true,
          canrequest: true,
          organizationId: created.id,
          creation_date: new Date(),
        },
      });

      if (admin.passwordHash) {
        await tx.accounts.create({
          data: {
            userId: user.userid,
            providerId: "credential",
            accountId: user.userid,
            password: admin.passwordHash,
          },
        });
      }

      await seedOrgDefaults(created.id, tx);
      return { organization: created, adminUserId: user.userid };
    },
  );

  notifyOrgCreated(organization);

  if (admin.passwordHash) {
    return { organization, adminUserId, setPasswordLinkSent: null };
  }

  let setPasswordLinkSent = false;
  try {
    setPasswordLinkSent = await sendSetPasswordLink({
      userId: adminUserId,
      email: admin.email,
      userName: `${admin.firstname} ${admin.lastname}`.trim(),
      organizationName: organization.name,
    });
  } catch (error) {
    logger.warn("Could not send the first admin's set-password link", {
      orgId: organization.id,
      error,
    });
  }
  return { organization, adminUserId, setPasswordLinkSent };
}
