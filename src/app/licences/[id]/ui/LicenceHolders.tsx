import prisma from "@/lib/prisma";

const holderSelect = { userid: true, firstname: true, lastname: true } as const;

/** Who holds the licence: the assigned user and everyone with a seat. */
export async function LicenceHolders({ licenceId }: { licenceId: string }) {
  const licence = await prisma.licence.findUnique({
    where: { licenceid: licenceId },
    select: {
      user: { select: holderSelect },
      seatAssignments: {
        where: { unassignedAt: null },
        orderBy: { seatNumber: "asc" },
        select: { user: { select: holderSelect } },
      },
    },
  });
  const holders = new Map(
    [licence?.user, ...(licence?.seatAssignments ?? []).map((s) => s.user)]
      .filter((user) => user != null)
      .map((user) => [user.userid, `${user.firstname} ${user.lastname}`]),
  );

  return (
    <section className="bg-card shadow-raised mt-6 rounded-xl p-4">
      <h2 className="text-muted-foreground mb-3 text-sm font-semibold">
        Held by
      </h2>
      {holders.size === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nobody holds this licence.
        </p>
      ) : (
        <ul className="text-sm">
          {[...holders].map(([userid, name]) => (
            <li key={userid} className="border-b py-1 last:border-0">
              {name}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
