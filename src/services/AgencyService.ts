import type { LocalAgencyRecord } from '../lib/db';
import {
  createAgencyRecord,
  deleteAgencyRecord,
  fetchAgencyById,
  getAllLocalAgencies,
  syncAgenciesFromFirestore,
  updateAgencyRecord,
  type AgencyActor,
  type AgencyStatus,
} from './AgencyDatabaseService';

export interface Agency {
  id: string;
  name: string;
  code?: string;
  city?: string;
  country?: string;
  address?: string;
  phone?: string;
  email?: string;
  observations?: string;
  managerId?: string | null;
  managerName?: string | null;
  vaultCapUSD?: number | null;
  vaultCapCDF?: number | null;
  operatingHours?: string;
  securityTier?: 'standard' | 'high_volume' | 'hub';
  status?: AgencyStatus | string;
  syncStatus?: LocalAgencyRecord['syncStatus'];
  lastSyncedAt?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
  [key: string]: unknown;
}

export interface CreateAgencyInput {
  id?: string;
  name: string;
  code?: string;
  city?: string;
  country?: string;
  address?: string;
  phone?: string;
  email?: string;
  observations?: string;
  managerId?: string | null;
  managerName?: string | null;
  vaultCapUSD?: number | null;
  vaultCapCDF?: number | null;
  operatingHours?: string;
  securityTier?: 'standard' | 'high_volume' | 'hub';
  status?: AgencyStatus;
  actor?: AgencyActor;
}

export const DEFAULT_AGENCIES: Agency[] = [];

function toAgencyInterface(record: LocalAgencyRecord): Agency {
  return {
    id: record.id,
    name: record.name,
    code: record.code,
    city: record.city,
    country: record.country,
    address: record.address,
    phone: record.phone,
    email: record.email,
    observations: record.observations,
    managerId: record.managerId ?? null,
    managerName: record.managerName ?? null,
    vaultCapUSD: record.vaultCapUSD ?? null,
    vaultCapCDF: record.vaultCapCDF ?? null,
    operatingHours: record.operatingHours,
    securityTier: record.securityTier,
    status: record.status,
    syncStatus: record.syncStatus,
    lastSyncedAt: record.lastSyncedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export async function getAgency(agencyId: string): Promise<Agency | null> {
  const record = await fetchAgencyById(agencyId);
  return record ? toAgencyInterface(record) : null;
}

export async function getAgencies(): Promise<Agency[]> {
  try {
    const result = await syncAgenciesFromFirestore();
    return result.agencies.map(toAgencyInterface);
  } catch (error) {
    console.warn('Ets AMANI - getAgencies bascule sur la base locale :', error);
    const local = await getAllLocalAgencies();
    return local.map(toAgencyInterface);
  }
}

export async function createAgency(input: CreateAgencyInput): Promise<Agency> {
  const created = await createAgencyRecord(input);
  return toAgencyInterface(created);
}

export async function updateAgency(
  agencyId: string,
  updates: Partial<Agency>,
  actor?: { uid: string; name: string; role: string }
): Promise<void> {
  await updateAgencyRecord(
    agencyId,
    updates as Partial<LocalAgencyRecord> & Record<string, unknown>,
    actor
  );
}

export async function deleteAgency(
  agencyId: string,
  actor?: { uid: string; name: string; role: string }
): Promise<void> {
  await deleteAgencyRecord(agencyId, actor);
}
