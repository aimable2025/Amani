import { db } from '../lib/db';
import type { AppUser } from '../types/auth';
import type {
  CommissionChargeMode,
  ExchangeCommissionPolicy,
  ExchangeCurrency,
  ExchangeMechanismType,
  ExchangeRateHistoryEntry,
  ExchangeRateRecord,
  ExchangeRateScope,
  ExchangeRateSnapshot,
  ExchangeRelationType,
} from '../types/exchange';
import { recordAuditLog } from './AuditService';
import {
  isExchangeRateCurrentlyValid,
  roundByCurrency,
} from './ExchangeCalculationService';

async function queueSyncItem(
  entity: 'exchangeRate' | 'exchangePolicy' | 'broadcast',
  entityId: string,
  operation: 'create' | 'update',
): Promise<void> {
  const existing = await db.syncQueue
    .where('status')
    .anyOf('pending', 'processing')
    .filter((item) => item.entity === entity && item.entityId === entityId)
    .first();
  if (existing) return;
  const now = Date.now();
  await db.syncQueue.add({
    entity,
    entityId,
    operation,
    attempts: 0,
    lastError: null,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${Date.now()}-${rand}`;
}

export function canManageExchangeRates(user: AppUser | null | undefined): boolean {
  if (!user) return false;
  return (
    user.role === 'directeur_general' ||
    user.role === 'administrateur_systeme' ||
    user.permissions?.includes('*') ||
    user.permissions?.includes('op.manage_exchange_rates')
  );
}

function assertCanManageExchangeRates(user: AppUser | null | undefined): asserts user is AppUser {
  if (!canManageExchangeRates(user)) {
    throw new Error(
      'Accès refusé : seuls le Directeur Général ou un Administrateur Système habilité peuvent publier ou modifier les taux et politiques de change.',
    );
  }
}

export async function listExchangeRates(options?: {
  agencyId?: string | null;
  includeInactive?: boolean;
}): Promise<ExchangeRateRecord[]> {
  const all = await db.exchangeRates.toArray();
  return all
    .filter((rate) => {
      if (!options?.includeInactive && !rate.isActive) return false;
      if (options?.agencyId) {
        return rate.scope === 'global' || rate.agencyId === options.agencyId;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === 'agence' ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
}

/**
 * Résolution stricte des taux actifs USD/CDF par ordre de priorité :
 * 1. Taux spécifique à l'agence, actif et non expiré le plus récent.
 * 2. Taux global publié par la DG, actif et non expiré le plus récent.
 * 3. null — ne réutilise JAMAIS silencieusement un taux expiré ou inactif.
 */
export async function resolveApplicableExchangeRate(
  agencyId?: string | null,
  nowMs = Date.now(),
): Promise<ExchangeRateRecord | null> {
  const all = await db.exchangeRates.toArray();

  if (agencyId) {
    const agencyCandidates = all
      .filter(
        (r) =>
          r.scope === 'agence' &&
          r.agencyId === agencyId &&
          isExchangeRateCurrentlyValid(r, nowMs),
      )
      .sort((a, b) => b.effectiveFrom - a.effectiveFrom || b.updatedAt - a.updatedAt);

    if (agencyCandidates.length > 0) {
      return agencyCandidates[0];
    }
  }

  const globalCandidates = all
    .filter((r) => r.scope === 'global' && isExchangeRateCurrentlyValid(r, nowMs))
    .sort((a, b) => b.effectiveFrom - a.effectiveFrom || b.updatedAt - a.updatedAt);

  return globalCandidates[0] ?? null;
}

export function buildRateSnapshot(
  rate: ExchangeRateRecord | null,
  appliedRate: number,
  appliedRateKind: 'achat' | 'vente' | 'aucun' | 'manuel',
): ExchangeRateSnapshot {
  const now = Date.now();
  if (!rate) {
    return {
      rateId: null,
      scope: appliedRateKind === 'manuel' ? 'manuel' : 'global',
      agencyId: null,
      agencyName: null,
      version: null,
      purchaseRate: appliedRateKind === 'achat' ? appliedRate : 0,
      sellingRate: appliedRateKind === 'vente' ? appliedRate : 0,
      appliedRate,
      appliedRateKind,
      effectiveFrom: null,
      effectiveUntil: null,
      capturedAt: now,
      publishedByName: null,
    };
  }
  return {
    rateId: rate.id,
    scope: rate.scope,
    agencyId: rate.agencyId,
    agencyName: rate.agencyName,
    version: rate.version,
    purchaseRate: rate.purchaseRate,
    sellingRate: rate.sellingRate,
    appliedRate,
    appliedRateKind,
    effectiveFrom: rate.effectiveFrom,
    effectiveUntil: rate.effectiveUntil,
    capturedAt: now,
    publishedByName: rate.publishedByName,
  };
}

export interface PublishExchangeRateInput {
  scope: ExchangeRateScope;
  agencyId?: string | null;
  agencyName?: string | null;
  purchaseRate: number;
  sellingRate: number;
  effectiveFrom?: number;
  effectiveUntil?: number | null;
  isActive?: boolean;
  note?: string;
  publishInAnnonces?: boolean;
}

export async function publishExchangeRate(
  input: PublishExchangeRateInput,
  actor: AppUser,
): Promise<ExchangeRateRecord> {
  assertCanManageExchangeRates(actor);

  if (!Number.isFinite(input.purchaseRate) || input.purchaseRate <= 0) {
    throw new Error("Le taux d'achat (1 USD en CDF) doit être strictement positif.");
  }
  if (!Number.isFinite(input.sellingRate) || input.sellingRate <= 0) {
    throw new Error('Le taux de vente (1 USD en CDF) doit être strictement positif.');
  }
  if (input.scope === 'agence' && !input.agencyId) {
    throw new Error('Veuillez sélectionner une agence pour un taux spécifique.');
  }

  const now = Date.now();
  const effectiveFrom = input.effectiveFrom ?? now;
  const effectiveUntil = input.effectiveUntil ?? null;
  if (effectiveUntil != null && effectiveUntil < effectiveFrom) {
    throw new Error('La date de fin de validité doit être postérieure à la date de début.');
  }

  const purchaseRate = roundByCurrency(input.purchaseRate, 'CDF');
  const sellingRate = roundByCurrency(input.sellingRate, 'CDF');

  const historyEntry: ExchangeRateHistoryEntry = {
    version: 1,
    purchaseRate,
    sellingRate,
    effectiveFrom,
    effectiveUntil,
    isActive: input.isActive !== false,
    changedByUid: actor.uid,
    changedByName: actor.displayName,
    changedAt: now,
    reason: input.note || 'Publication initiale du taux officiel',
  };

  const record: ExchangeRateRecord = {
    id: generateId('RATE'),
    scope: input.scope,
    agencyId: input.scope === 'agence' ? input.agencyId ?? null : null,
    agencyName: input.scope === 'agence' ? input.agencyName ?? null : null,
    baseCurrency: 'USD',
    quoteCurrency: 'CDF',
    purchaseRate,
    sellingRate,
    effectiveFrom,
    effectiveUntil,
    isActive: input.isActive !== false,
    version: 1,
    note: input.note?.trim() || undefined,
    publishedByUid: actor.uid,
    publishedByName: actor.displayName,
    publishedByRole: actor.role,
    history: [historyEntry],
    syncStatus: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  await db.exchangeRates.put(record);
  await queueSyncItem('exchangeRate', record.id, 'create');

  if (input.publishInAnnonces !== false && record.isActive) {
    await publishExchangeRateBroadcast(record, actor);
  }

  await recordAuditLog({
    category: 'finance',
    severity: 'info',
    action: 'EXCHANGE_RATE_PUBLISHED',
    details: `Publication taux ${record.scope === 'agence' ? record.agencyName || record.agencyId : 'Général'} : Achat ${purchaseRate} CDF / Vente ${sellingRate} CDF.`,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    agencyId: record.agencyId ?? undefined,
    agencyName: record.agencyName ?? undefined,
    metadata: {
      rateId: record.id,
      scope: record.scope,
      purchaseRate,
      sellingRate,
      effectiveFrom,
      effectiveUntil,
    },
  }).catch(() => undefined);

  return record;
}

export async function updateExchangeRate(
  rateId: string,
  updates: {
    purchaseRate: number;
    sellingRate: number;
    effectiveFrom?: number;
    effectiveUntil?: number | null;
    isActive?: boolean;
    note?: string;
    reason?: string;
    publishInAnnonces?: boolean;
  },
  actor: AppUser,
): Promise<ExchangeRateRecord> {
  assertCanManageExchangeRates(actor);

  const existing = await db.exchangeRates.get(rateId);
  if (!existing) {
    throw new Error('Enregistrement de taux introuvable.');
  }
  if (!Number.isFinite(updates.purchaseRate) || updates.purchaseRate <= 0) {
    throw new Error("Le taux d'achat doit être strictement positif.");
  }
  if (!Number.isFinite(updates.sellingRate) || updates.sellingRate <= 0) {
    throw new Error('Le taux de vente doit être strictement positif.');
  }

  const now = Date.now();
  const effectiveFrom = updates.effectiveFrom ?? existing.effectiveFrom;
  const effectiveUntil =
    updates.effectiveUntil !== undefined ? updates.effectiveUntil : existing.effectiveUntil;
  if (effectiveUntil != null && effectiveUntil < effectiveFrom) {
    throw new Error('La date de fin de validité doit être postérieure à la date de début.');
  }

  const nextVersion = (existing.version || 1) + 1;
  const purchaseRate = roundByCurrency(updates.purchaseRate, 'CDF');
  const sellingRate = roundByCurrency(updates.sellingRate, 'CDF');
  const isActive = updates.isActive !== undefined ? updates.isActive : existing.isActive;

  const historyEntry: ExchangeRateHistoryEntry = {
    version: nextVersion,
    purchaseRate,
    sellingRate,
    effectiveFrom,
    effectiveUntil,
    isActive,
    changedByUid: actor.uid,
    changedByName: actor.displayName,
    changedAt: now,
    reason: updates.reason?.trim() || 'Mise à jour du taux officiel',
  };

  const updated: ExchangeRateRecord = {
    ...existing,
    purchaseRate,
    sellingRate,
    effectiveFrom,
    effectiveUntil,
    isActive,
    version: nextVersion,
    note: updates.note !== undefined ? updates.note.trim() || undefined : existing.note,
    publishedByUid: actor.uid,
    publishedByName: actor.displayName,
    publishedByRole: actor.role,
    history: [historyEntry, ...(existing.history || [])],
    syncStatus: 'pending',
    updatedAt: now,
  };

  await db.exchangeRates.put(updated);
  await queueSyncItem('exchangeRate', updated.id, 'update');

  if (updates.publishInAnnonces !== false && updated.isActive) {
    await publishExchangeRateBroadcast(updated, actor);
  }

  await recordAuditLog({
    category: 'finance',
    severity: 'warning',
    action: 'EXCHANGE_RATE_UPDATED',
    details: `Mise à jour taux ${updated.id} (v${nextVersion}) : Achat ${existing.purchaseRate}→${purchaseRate} CDF / Vente ${existing.sellingRate}→${sellingRate} CDF. Les opérations historiques restent inchangées.`,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    agencyId: updated.agencyId ?? undefined,
    agencyName: updated.agencyName ?? undefined,
    metadata: {
      rateId: updated.id,
      version: nextVersion,
      previousPurchaseRate: existing.purchaseRate,
      previousSellingRate: existing.sellingRate,
      purchaseRate,
      sellingRate,
    },
  }).catch(() => undefined);

  return updated;
}

export async function toggleExchangeRateActive(
  rateId: string,
  isActive: boolean,
  actor: AppUser,
  reason?: string,
): Promise<ExchangeRateRecord> {
  const existing = await db.exchangeRates.get(rateId);
  if (!existing) {
    throw new Error('Enregistrement de taux introuvable.');
  }
  return updateExchangeRate(
    rateId,
    {
      purchaseRate: existing.purchaseRate,
      sellingRate: existing.sellingRate,
      effectiveFrom: existing.effectiveFrom,
      effectiveUntil: existing.effectiveUntil,
      isActive,
      reason: reason || (isActive ? 'Réactivation du taux' : 'Désactivation du taux'),
      publishInAnnonces: false,
    },
    actor,
  );
}

async function publishExchangeRateBroadcast(
  rate: ExchangeRateRecord,
  actor: AppUser,
): Promise<void> {
  const now = Date.now();
  const scopeLabel =
    rate.scope === 'agence' ? rate.agencyName || rate.agencyId || 'Agence' : 'Toutes agences';
  const endLabel = rate.effectiveUntil
    ? ` jusqu'au ${new Date(rate.effectiveUntil).toLocaleString('fr-FR')}`
    : '';
  const unitMargin = rate.sellingRate - rate.purchaseRate;

  const broadcastId = generateId('BRD-RATE');
  await db.broadcasts.put({
    id: broadcastId,
    title: `TAUX DE CHANGE — ETS AMANI (${scopeLabel})`,
    message:
      `Taux d'achat : 1 USD = ${rate.purchaseRate.toLocaleString('fr-FR')} CDF\n` +
      `Taux de vente : 1 USD = ${rate.sellingRate.toLocaleString('fr-FR')} CDF\n` +
      `Marge indicative : ${unitMargin.toLocaleString('fr-FR')} CDF / USD\n` +
      `Validité : à partir du ${new Date(rate.effectiveFrom).toLocaleString('fr-FR')}${endLabel}` +
      (rate.note ? `\nNote : ${rate.note}` : ''),
    severity: 'important',
    scope: rate.scope === 'agence' ? 'agence' : 'global',
    agencyId: rate.scope === 'agence' ? rate.agencyId : null,
    agencyName: rate.scope === 'agence' ? rate.agencyName : null,
    requiresAck: false,
    requiresReadConfirmation: false,
    blockingUntilAck: false,
    acknowledgedBy: [],
    readBy: [actor.uid],
    authorId: actor.uid,
    authorName: actor.displayName,
    authorRole: actor.role,
    kind: 'exchange_rate',
    rateSnapshot: buildRateSnapshot(rate, rate.sellingRate, 'vente'),
    syncStatus: 'pending',
    createdAt: now,
    updatedAt: now,
  });
  await queueSyncItem('broadcast', broadcastId, 'create');
}

/* -------------------------------------------------------------------------- */
/* Politiques de commissions (%) & marges commerciales configurées par la DG  */
/* -------------------------------------------------------------------------- */

export interface SaveExchangePolicyInput {
  id?: string;
  scope: ExchangeRateScope;
  agencyId?: string | null;
  agencyName?: string | null;
  operationType: ExchangeMechanismType;
  relationType: ExchangeRelationType | 'tous';
  sourceNetwork: string | 'tous';
  destinationNetwork: string | 'tous';
  currency: ExchangeCurrency | 'tous';
  clientType?: 'client' | 'abonne' | 'agent' | 'tous';
  minAmount?: number;
  maxAmount?: number | null;
  allowedRates: number[];
  defaultRate: number;
  maxRate: number;
  allowZeroCommission: boolean;
  allowCustomRate: boolean;
  defaultChargeMode: CommissionChargeMode;
  minMarginCdf: number;
  maxMarginCdf: number | null;
  allowNegativeMargin: boolean;
  note?: string;
}

export async function listExchangePolicies(agencyId?: string | null): Promise<ExchangeCommissionPolicy[]> {
  const all = await db.exchangePolicies.toArray();
  return all
    .filter((p) => {
      if (!agencyId) return true;
      return p.scope === 'global' || p.agencyId === agencyId;
    })
    .sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === 'agence' ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
}

export async function saveExchangePolicy(
  input: SaveExchangePolicyInput,
  actor: AppUser,
): Promise<ExchangeCommissionPolicy> {
  assertCanManageExchangeRates(actor);

  if (input.scope === 'agence' && !input.agencyId) {
    throw new Error('Veuillez sélectionner une agence pour une politique spécifique.');
  }
  if (!Number.isFinite(input.maxRate) || input.maxRate < 0 || input.maxRate >= 100) {
    throw new Error('Le plafond de commission (%) doit être compris entre 0 et 99,99 %.');
  }
  if (!Number.isFinite(input.defaultRate) || input.defaultRate < 0 || input.defaultRate > input.maxRate) {
    throw new Error('Le taux par défaut doit être compris entre 0 % et le plafond maximal.');
  }

  const normalizedAllowed = Array.from(
    new Set(
      input.allowedRates
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v >= 0 && v <= input.maxRate),
    ),
  ).sort((a, b) => a - b);

  const now = Date.now();
  const existing = input.id ? await db.exchangePolicies.get(input.id) : undefined;
  const record: ExchangeCommissionPolicy = {
    id: existing?.id || input.id || generateId('FXPOL'),
    scope: input.scope,
    agencyId: input.scope === 'agence' ? input.agencyId ?? null : null,
    agencyName: input.scope === 'agence' ? input.agencyName ?? null : null,
    operationType: input.operationType,
    relationType: input.relationType,
    sourceNetwork: input.sourceNetwork || 'tous',
    destinationNetwork: input.destinationNetwork || 'tous',
    currency: input.currency || 'tous',
    clientType: input.clientType || 'tous',
    minAmount: input.minAmount ?? 0,
    maxAmount: input.maxAmount ?? null,
    allowedRates: normalizedAllowed,
    defaultRate: input.defaultRate,
    maxRate: input.maxRate,
    allowZeroCommission: input.allowZeroCommission,
    allowCustomRate: input.allowCustomRate,
    defaultChargeMode: input.defaultChargeMode,
    minMarginCdf: input.minMarginCdf ?? 0,
    maxMarginCdf: input.maxMarginCdf ?? null,
    allowNegativeMargin: input.allowNegativeMargin,
    note: input.note?.trim() || undefined,
    updatedByUid: actor.uid,
    updatedByName: actor.displayName,
    syncStatus: 'pending',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  await db.exchangePolicies.put(record);
  await queueSyncItem('exchangePolicy', record.id, existing ? 'update' : 'create');

  await recordAuditLog({
    category: 'finance',
    severity: 'info',
    action: existing ? 'EXCHANGE_POLICY_UPDATED' : 'EXCHANGE_POLICY_CREATED',
    details: `Politique ${record.operationType} (${record.relationType}) : max ${record.maxRate} %, 0 % ${record.allowZeroCommission ? 'autorisé' : 'interdit'}, mode ${record.defaultChargeMode}.`,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    agencyId: record.agencyId ?? undefined,
    agencyName: record.agencyName ?? undefined,
    metadata: {
      policyId: record.id,
      operationType: record.operationType,
      maxRate: record.maxRate,
      allowZeroCommission: record.allowZeroCommission,
      allowCustomRate: record.allowCustomRate,
    },
  }).catch(() => undefined);

  return record;
}

/**
 * Résout la politique DG la plus spécifique correspondant au contexte de l'opération.
 */
export async function resolveExchangePolicy(criteria: {
  agencyId?: string | null;
  operationType: ExchangeMechanismType;
  relationType: ExchangeRelationType;
  sourceNetwork?: string;
  destinationNetwork?: string;
  currency?: ExchangeCurrency;
  amount?: number;
  clientType?: 'client' | 'abonne' | 'agent';
}): Promise<ExchangeCommissionPolicy | null> {
  const all = await db.exchangePolicies.toArray();
  const norm = (s?: string | null) => String(s || '').trim().toLowerCase();

  let best: { policy: ExchangeCommissionPolicy; score: number } | null = null;

  for (const p of all) {
    if (p.operationType !== criteria.operationType) continue;
    if (p.scope === 'agence' && p.agencyId !== criteria.agencyId) continue;
    if (p.relationType !== 'tous' && p.relationType !== criteria.relationType) continue;
    if (
      p.sourceNetwork !== 'tous' &&
      criteria.sourceNetwork &&
      norm(p.sourceNetwork) !== norm(criteria.sourceNetwork)
    ) {
      continue;
    }
    if (
      p.destinationNetwork !== 'tous' &&
      criteria.destinationNetwork &&
      norm(p.destinationNetwork) !== norm(criteria.destinationNetwork)
    ) {
      continue;
    }
    if (p.currency !== 'tous' && criteria.currency && p.currency !== criteria.currency) {
      continue;
    }
    if (
      p.clientType &&
      p.clientType !== 'tous' &&
      criteria.clientType &&
      p.clientType !== criteria.clientType
    ) {
      continue;
    }
    if (criteria.amount != null) {
      if (p.minAmount != null && criteria.amount < p.minAmount) continue;
      if (p.maxAmount != null && criteria.amount > p.maxAmount) continue;
    }

    let score = 0;
    if (p.scope === 'agence') score += 32;
    if (p.relationType !== 'tous') score += 16;
    if (p.sourceNetwork !== 'tous') score += 8;
    if (p.destinationNetwork !== 'tous') score += 8;
    if (p.currency !== 'tous') score += 4;
    if (p.clientType && p.clientType !== 'tous') score += 2;
    if (p.minAmount || p.maxAmount != null) score += 1;

    if (
      !best ||
      score > best.score ||
      (score === best.score && p.updatedAt > best.policy.updatedAt)
    ) {
      best = { policy: p, score };
    }
  }

  return best?.policy ?? null;
}
