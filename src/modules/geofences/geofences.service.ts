import { Service } from 'typedi';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { GeofenceLocation } from '../../models/entities/geofence-location';
import { StaffGeofenceLocation } from '../../models/entities/staff-geofence-location';
import { unixSeconds } from '../../utils/unix-time';
import type { CreateGeofenceInput, UpdateGeofenceInput } from './geofences.schema';

export interface GeofenceLocationDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  address: string | null;
  isEverywhere: boolean;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  isActive: boolean;
  assignedStaffCount: number;
  createdAt: number;
  updatedAt: number;
}

@Service()
export class GeofencesService {
  /** Ensures every org has the pre-seeded default "Everywhere (Unrestricted)" option. */
  async ensureDefaultEverywhere(organizationId: string, actorUserId?: string): Promise<GeofenceLocation> {
    const repo = dbConfig.getRepository(GeofenceLocation);
    const existing = await repo.findOne({
      where: { organizationId, isEverywhere: true, isDeleted: false },
    });
    if (existing) return existing;

    const now = unixSeconds();
    const row = repo.create({
      organizationId,
      code: 'GEO-ALL',
      name: 'Everywhere (Unrestricted)',
      description:
        'Default system policy allowing punch-in and punch-out from any GPS location while recording coordinates.',
      address: null,
      isEverywhere: true,
      latitude: null,
      longitude: null,
      radiusMeters: 0,
      isActive: true,
      isDeleted: false,
      createdBy: actorUserId || null,
      updatedBy: actorUserId || null,
      createdDate: now,
      updatedDate: now,
    });
    try {
      return await repo.save(row);
    } catch {
      const refetch = await repo.findOne({
        where: { organizationId, isEverywhere: true, isDeleted: false },
      });
      if (refetch) return refetch;
      throw new ApiError('Geofences.ensureDefault', 'Failed to initialize default geofence option.', 500);
    }
  }

  private async countAssignments(organizationId: string, ids: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (ids.length === 0) return map;
    const rows = (await dbConfig.query(
      `SELECT sgl.geofence_location_id AS id, COUNT(*)::int AS cnt
       FROM staff_geofence_locations sgl
       INNER JOIN staff_members sm ON sm.staff_member_id = sgl.staff_member_id AND sm.is_deleted = FALSE
       WHERE sgl.organization_id = $1
         AND sgl.geofence_location_id = ANY($2::uuid[])
       GROUP BY sgl.geofence_location_id`,
      [organizationId, ids],
    )) as Array<{ id: string; cnt: number }>;
    for (const r of rows) {
      map.set(r.id, Number(r.cnt || 0));
    }
    return map;
  }

  private toDto(row: GeofenceLocation, assignedStaffCount = 0): GeofenceLocationDto {
    return {
      id: row.geofenceLocationId,
      code: row.code,
      name: row.name,
      description: row.description,
      address: row.address,
      isEverywhere: Boolean(row.isEverywhere),
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      radiusMeters: Number(row.radiusMeters || 0),
      isActive: Boolean(row.isActive),
      assignedStaffCount,
      createdAt: row.createdDate,
      updatedAt: row.updatedDate,
    };
  }

  async list(organizationId: string, search?: string): Promise<GeofenceLocationDto[]> {
    await this.ensureDefaultEverywhere(organizationId);
    const repo = dbConfig.getRepository(GeofenceLocation);
    const rows = await repo.find({
      where: { organizationId, isDeleted: false },
      order: { isEverywhere: 'DESC', name: 'ASC' },
    });
    const q = search?.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.code.toLowerCase().includes(q) ||
            (r.address ?? '').toLowerCase().includes(q),
        )
      : rows;
    const countMap = await this.countAssignments(
      organizationId,
      filtered.map((r) => r.geofenceLocationId),
    );
    return filtered.map((r) => this.toDto(r, countMap.get(r.geofenceLocationId) ?? 0));
  }

  async listOptions(organizationId: string): Promise<GeofenceLocationDto[]> {
    await this.ensureDefaultEverywhere(organizationId);
    const rows = await dbConfig.getRepository(GeofenceLocation).find({
      where: { organizationId, isDeleted: false, isActive: true },
      order: { isEverywhere: 'DESC', name: 'ASC' },
    });
    return rows.map((r) => this.toDto(r, 0));
  }

  async create(
    organizationId: string,
    input: CreateGeofenceInput,
    actorUserId?: string,
  ): Promise<GeofenceLocationDto> {
    await this.ensureDefaultEverywhere(organizationId, actorUserId);
    const repo = dbConfig.getRepository(GeofenceLocation);
    const existingCount = await repo.count({ where: { organizationId } });
    const code =
      input.code?.trim().toUpperCase() || `GEO-${String(existingCount + 1).padStart(3, '0')}`;

    const duplicate = await repo.findOne({
      where: { organizationId, code, isDeleted: false },
    });
    if (duplicate) {
      throw new ApiError('Geofences.create', `Geofence code "${code}" already exists.`, 409);
    }

    const now = unixSeconds();
    const saved = await repo.save(
      repo.create({
        organizationId,
        code,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        address: input.address?.trim() || null,
        isEverywhere: false,
        latitude: Number(input.latitude),
        longitude: Number(input.longitude),
        radiusMeters: Number(input.radiusMeters),
        isActive: input.isActive ?? true,
        isDeleted: false,
        createdBy: actorUserId || null,
        updatedBy: actorUserId || null,
        createdDate: now,
        updatedDate: now,
      }),
    );
    return this.toDto(saved, 0);
  }

  async update(
    organizationId: string,
    id: string,
    input: UpdateGeofenceInput,
    actorUserId?: string,
  ): Promise<GeofenceLocationDto> {
    const repo = dbConfig.getRepository(GeofenceLocation);
    const row = await repo.findOne({
      where: { organizationId, geofenceLocationId: id, isDeleted: false },
    });
    if (!row) {
      throw new ApiError('Geofences.update', 'Geofence location not found.', 404);
    }
    if (row.isEverywhere) {
      if (input.isActive === false) {
        throw new ApiError(
          'Geofences.update',
          'The default Everywhere geofence option cannot be deactivated.',
          400,
        );
      }
      if (input.name !== undefined) row.name = input.name.trim();
      if (input.description !== undefined) row.description = input.description?.trim() || null;
    } else {
      if (input.name !== undefined) row.name = input.name.trim();
      if (input.description !== undefined) row.description = input.description?.trim() || null;
      if (input.address !== undefined) row.address = input.address?.trim() || null;
      if (input.latitude !== undefined && input.latitude !== null) row.latitude = Number(input.latitude);
      if (input.longitude !== undefined && input.longitude !== null) row.longitude = Number(input.longitude);
      if (input.radiusMeters !== undefined) row.radiusMeters = Number(input.radiusMeters);
      if (input.isActive !== undefined) row.isActive = input.isActive;
    }
    row.updatedBy = actorUserId || null;
    row.updatedDate = unixSeconds();
    const saved = await repo.save(row);
    const countMap = await this.countAssignments(organizationId, [saved.geofenceLocationId]);
    return this.toDto(saved, countMap.get(saved.geofenceLocationId) ?? 0);
  }

  async softDelete(organizationId: string, id: string, actorUserId?: string): Promise<{ deleted: boolean }> {
    const repo = dbConfig.getRepository(GeofenceLocation);
    const row = await repo.findOne({
      where: { organizationId, geofenceLocationId: id, isDeleted: false },
    });
    if (!row) {
      throw new ApiError('Geofences.delete', 'Geofence location not found.', 404);
    }
    if (row.isEverywhere) {
      throw new ApiError(
        'Geofences.delete',
        'The default Everywhere geofence option cannot be deleted.',
        400,
      );
    }
    const countMap = await this.countAssignments(organizationId, [id]);
    const assignedCount = countMap.get(id) ?? 0;
    if (assignedCount > 0) {
      throw new ApiError(
        'Geofences.delete',
        `Cannot delete "${row.name}" because it is assigned to ${assignedCount} active staff member(s). Reassign them first.`,
        409,
      );
    }
    row.isDeleted = true;
    row.isActive = false;
    row.updatedBy = actorUserId || null;
    row.updatedDate = unixSeconds();
    await repo.save(row);
    return { deleted: true };
  }

  async getStaffGeofenceIds(organizationId: string, staffMemberIds: string[]): Promise<Map<string, GeofenceLocation[]>> {
    const map = new Map<string, GeofenceLocation[]>();
    if (staffMemberIds.length === 0) return map;

    const links = await dbConfig.getRepository(StaffGeofenceLocation).find({
      where: { organizationId, staffMemberId: In(staffMemberIds) },
    });
    if (links.length === 0) return map;

    const locIds = [...new Set(links.map((l) => l.geofenceLocationId))];
    const locs = await dbConfig.getRepository(GeofenceLocation).find({
      where: { organizationId, geofenceLocationId: In(locIds), isDeleted: false },
    });
    const locMap = new Map(locs.map((l) => [l.geofenceLocationId, l]));

    for (const link of links) {
      const loc = locMap.get(link.geofenceLocationId);
      if (!loc) continue;
      const list = map.get(link.staffMemberId) ?? [];
      list.push(loc);
      map.set(link.staffMemberId, list);
    }
    return map;
  }
}
