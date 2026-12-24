import { CustomFieldValue } from "@/components/CustomFieldValue";
import { DetailCard } from "@/components/DetailPrimitives";
import { getCustomFields, type CustomFieldEntity } from "@/lib/custom-fields";

/**
 * The custom fields of one record on its detail page. The page checks the
 * viewer's right to view the record and loads it within the organization.
 */
export async function CustomFieldsCard({
  organizationId,
  entityType,
  entityId,
  className,
}: {
  organizationId: string | undefined;
  entityType: CustomFieldEntity;
  entityId: string;
  className?: string;
}) {
  // Never pass an undefined organization to Prisma: it would drop the filter.
  if (!organizationId) return null;
  const fields = await getCustomFields(organizationId, entityType, entityId);
  if (fields.length === 0) return null;

  return (
    <div className={className}>
      <DetailCard title="Custom Fields">
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => (
            <CustomFieldValue
              key={field.id}
              name={field.name}
              fieldType={field.fieldType}
              value={field.value}
            />
          ))}
        </dl>
      </DetailCard>
    </div>
  );
}
