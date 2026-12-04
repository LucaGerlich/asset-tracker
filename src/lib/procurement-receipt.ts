import { z } from "zod";

export const receiveItemSchema = z.object({
  itemId: z.string().uuid(),
  receivedQty: z.number().int().min(1).max(1000),
  condition: z.string().min(1).max(50),
});

export const receiveGoodsSchema = z.object({
  notes: z.string().optional(),
  items: z.array(receiveItemSchema).min(1),
});

export type ReceiveGoodsInput = z.infer<typeof receiveGoodsSchema>;
