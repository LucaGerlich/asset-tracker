import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Reference, ReferenceField } from "@/lib/import-fields";

export type ReferenceOptions = Record<
  ReferenceField,
  { id: string; name: string }[]
>;

/** Pickers for references the file has no column or an empty cell for. */
export function ReferenceDefaults({
  references,
  options,
  values,
  onChange,
}: {
  references: (Reference & { required: boolean })[];
  options: ReferenceOptions;
  values: Partial<Record<ReferenceField, string>>;
  onChange: (field: ReferenceField, id: string) => void;
}) {
  if (references.length === 0) return null;

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Defaults for all rows</p>
      <p className="text-muted-foreground text-sm">
        Every item needs these. Choose what the imported items get where your
        file has no column or an empty cell for them.
      </p>
      {references.map(({ field, label, required }) => (
        <div
          key={field}
          className="grid grid-cols-[1fr_2fr] items-center gap-3 sm:grid-cols-[200px_1fr_1fr]"
        >
          <label htmlFor={`default-${field}`} className="text-sm font-medium">
            Default {label}
            {required ? (
              <span className="text-destructive ml-0.5">*</span>
            ) : (
              <span className="text-muted-foreground font-normal">
                {" "}
                (empty cells)
              </span>
            )}
          </label>
          <Select
            value={values[field] ?? ""}
            onValueChange={(id) => onChange(field, id)}
            disabled={options[field].length === 0}
          >
            <SelectTrigger id={`default-${field}`} className="h-9">
              <SelectValue
                placeholder={
                  options[field].length === 0
                    ? `Create a ${label} first`
                    : `Select ${label}...`
                }
              />
            </SelectTrigger>
            <SelectContent>
              {options[field].map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  );
}
