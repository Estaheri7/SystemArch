import { definitionSchema } from "@systemarch/domain";
import { z } from "zod";

export { definitionSchema, propertySchema } from "@systemarch/domain";
export type { Definition, Property } from "@systemarch/domain";

export const catalogPath = "/api/v1/catalog";
export const catalogSchema = z.array(z.strictObject({
  definition: definitionSchema,
  hash: z.string().regex(/^[a-f0-9]{64}$/),
})).max(1000);

export type Catalog = z.infer<typeof catalogSchema>;
