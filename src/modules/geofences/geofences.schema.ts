import { z } from 'zod';

const optionalCoord = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number().finite().min(min).max(max).nullable(),
  );

export const createGeofenceSchema = z
  .object({
    code: z.string().trim().min(1, 'Code is required').max(50).optional(),
    name: z.string().trim().min(2, 'Location name is required').max(150),
    description: z.string().trim().max(500).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    latitude: optionalCoord(-90, 90),
    longitude: optionalCoord(-180, 180),
    radiusMeters: z.coerce.number().int().min(10, 'Minimum radius is 10 meters').max(50000, 'Maximum radius is 50,000 meters').default(100),
    isActive: z.boolean().optional().default(true),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.latitude === null || data.latitude === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['latitude'],
        message: 'Latitude is required for custom geofence locations.',
      });
    }
    if (data.longitude === null || data.longitude === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['longitude'],
        message: 'Longitude is required for custom geofence locations.',
      });
    }
  });

export const updateGeofenceSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    latitude: optionalCoord(-90, 90).optional(),
    longitude: optionalCoord(-180, 180).optional(),
    radiusMeters: z.coerce.number().int().min(10).max(50000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const geofenceIdParamsSchema = z.object({
  id: z.string().uuid('Invalid geofence location id'),
});

export const geofenceSchemas = {
  create: createGeofenceSchema,
  update: updateGeofenceSchema,
  idParams: geofenceIdParamsSchema,
} as const;

export type CreateGeofenceInput = z.infer<typeof createGeofenceSchema>;
export type UpdateGeofenceInput = z.infer<typeof updateGeofenceSchema>;
