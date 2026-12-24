-- Each request line records the purchase order that carries it.
ALTER TABLE "public"."purchase_request_items"
  ADD COLUMN IF NOT EXISTS "purchaseOrderId" UUID;

ALTER TABLE "public"."purchase_request_items"
  ADD CONSTRAINT "purchase_request_items_purchaseOrderId_fkey"
  FOREIGN KEY ("purchaseOrderId") REFERENCES "public"."purchase_orders"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "purchase_request_items_purchaseOrderId_idx"
  ON "public"."purchase_request_items"("purchaseOrderId");

-- Link existing lines by request and supplier. A line stays unlinked when no
-- order, or more than one, matches.
UPDATE "public"."purchase_request_items" AS item
SET "purchaseOrderId" = po."id"
FROM "public"."purchase_orders" AS po
WHERE item."purchaseOrderId" IS NULL
  AND po."purchaseRequestId" = item."purchaseRequestId"
  AND po."supplierId" IS NOT DISTINCT FROM item."supplierId"
  AND NOT EXISTS (
    SELECT 1 FROM "public"."purchase_orders" AS other
    WHERE other."purchaseRequestId" = po."purchaseRequestId"
      AND other."supplierId" IS NOT DISTINCT FROM po."supplierId"
      AND other."id" <> po."id"
  );

-- Orders are received when their own lines, or all lines of their request,
-- have arrived. The second case covers orders that no line could be linked to.
UPDATE "public"."purchase_orders" AS po
SET "status" = 'received', "updatedAt" = CURRENT_TIMESTAMP
WHERE po."status" IN ('draft', 'sent', 'acknowledged', 'partially_received')
  AND (
    (
      EXISTS (
        SELECT 1 FROM "public"."purchase_request_items" AS item
        WHERE item."purchaseOrderId" = po."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "public"."purchase_request_items" AS item
        WHERE item."purchaseOrderId" = po."id"
          AND item."receivedQuantity" < item."quantity"
      )
    )
    OR (
      EXISTS (
        SELECT 1 FROM "public"."purchase_request_items" AS item
        WHERE item."purchaseRequestId" = po."purchaseRequestId"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "public"."purchase_request_items" AS item
        WHERE item."purchaseRequestId" = po."purchaseRequestId"
          AND item."receivedQuantity" < item."quantity"
      )
    )
  );

-- Requests whose goods have all arrived are received.
UPDATE "public"."purchase_requests" AS pr
SET "status" = 'received', "updatedAt" = CURRENT_TIMESTAMP
WHERE pr."status" = 'ordered'
  AND EXISTS (
    SELECT 1 FROM "public"."purchase_request_items" AS item
    WHERE item."purchaseRequestId" = pr."id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "public"."purchase_request_items" AS item
    WHERE item."purchaseRequestId" = pr."id"
      AND item."receivedQuantity" < item."quantity"
  );
