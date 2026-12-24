import { hasEffectivePermission, type AuthUser } from "@/lib/api-auth";
import { licenceRights, type LicenceRights } from "@/lib/licence-key";
import { LICENCE_HOLDER_PERMISSIONS } from "@/lib/licence-key-markers";

/** `licenceRights` of an API caller, a session or a key. */
export async function apiLicenceRights(user: AuthUser): Promise<LicenceRights> {
  const held = await Promise.all(
    LICENCE_HOLDER_PERMISSIONS.map(async (permission) =>
      (await hasEffectivePermission(user, permission)) ? permission : "",
    ),
  );
  // An administrator's session holds every permission above already.
  return licenceRights({ isAdmin: false, permissions: new Set(held) });
}
