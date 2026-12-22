import { z } from 'zod';

/** Browser push endpoints are always https URLs issued by the push service. */
const endpointSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .url()
  .refine((v) => v.startsWith('https://'), { message: 'Push endpoint must be an https URL' });

/** base64url key material from PushSubscription.toJSON().keys */
const keySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+=*$/, 'Invalid push key encoding');

export const pushSchemas = {
  subscribe: z
    .object({
      endpoint: endpointSchema,
      expirationTime: z.number().nullable().optional(),
      keys: z.object({ p256dh: keySchema, auth: keySchema }),
    })
    .strip(),
  unsubscribe: z.object({ endpoint: endpointSchema }).strip(),
};
