import type { Holding } from "@/lib/user-holdings";

/** What the person still has, shown before their data is removed anyway. */
export function HoldingsWarning({ holdings }: { holdings: Holding[] }) {
  if (holdings.length === 0) return null;
  return (
    <div role="alert" className="border-destructive rounded-md border p-3">
      <p className="text-sm font-medium">
        Still assigned or open. Nothing is returned automatically.
      </p>
      <ul className="mt-2 max-h-40 list-inside list-disc overflow-y-auto text-sm">
        {holdings.map((holding, index) => (
          <li key={index}>
            {holding.kind}: {holding.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
