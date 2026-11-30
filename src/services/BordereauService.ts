import { db } from '../lib/db';
import type { AppUser } from '../types/auth';
import type {
  Bordereau,
  BordereauType,
  Operation,
  OperationStepEvent,
} from '../types/operation';
import { recordAuditLog } from './AuditService';
import {
  assertOperationPermission,
  hasOperationPermission,
} from './OperationPermissionService';

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function generateBordereauNumber(): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate(),
  ).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(
    2,
    '0',
  )}`;
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `BRD-${date}-${time}-${rand}`;
}

async function enqueueBordereauSync(
  entityId: string,
  operation: 'create' | 'update' | 'delete',
): Promise<void> {
  const now = Date.now();
  const existing = await db.syncQueue
    .where({ entity: 'bordereau', entityId })
    .first();

  if (existing?.id !== undefined) {
    await db.syncQueue.update(existing.id, {
      operation,
      status: 'pending',
      lastError: null,
      updatedAt: now,
    });
    return;
  }

  await db.syncQueue.add({
    entity: 'bordereau',
    entityId,
    operation,
    attempts: 0,
    lastError: null,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });
}

async function enqueueOperationSync(entityId: string): Promise<void> {
  const now = Date.now();
  const existing = await db.syncQueue
    .where({ entity: 'operation', entityId })
    .first();
  if (existing?.id !== undefined) {
    await db.syncQueue.update(existing.id, {
      operation: 'update',
      status: 'pending',
      lastError: null,
      updatedAt: now,
    });
    return;
  }
  await db.syncQueue.add({
    entity: 'operation',
    entityId,
    operation: 'update',
    attempts: 0,
    lastError: null,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });
}

export async function createBordereau(
  input: {
    agencyId: string;
    agencyName: string;
    type?: BordereauType;
    operationIds: string[];
    notes?: string;
    recipientName?: string;
    recipientAgencyOrService?: string;
  },
  actor: AppUser,
): Promise<Bordereau> {
  assertOperationPermission(actor, 'op.prepare_bordereau');

  if (!input.operationIds || input.operationIds.length === 0) {
    throw new Error('Sélectionnez au moins une opération pour établir un bordereau.');
  }

  const ops: Operation[] = [];
  for (const opId of input.operationIds) {
    const op = await db.operations.get(opId);
    if (op) ops.push(op);
  }
  if (ops.length === 0) {
    throw new Error('Aucune opération valide trouvée pour ce bordereau.');
  }

  let totalAmountUSD = 0;
  let totalAmountCDF = 0;
  let totalCommissionUSD = 0;
  let totalCommissionCDF = 0;
  const distinctCategories = new Set<string>();

  for (const op of ops) {
    if (op.serviceCategory) distinctCategories.add(op.serviceCategory);
    const amt = Number(op.amountSent ?? op.amount ?? 0);
    const cur = op.sentCurrency ?? op.currency;
    if (cur === 'USD') totalAmountUSD += amt;
    else if (cur === 'CDF') totalAmountCDF += amt;

    const comm = Number(op.commissionAmount ?? 0);
    const commCur = op.commissionCurrency ?? cur;
    if (commCur === 'USD') totalCommissionUSD += comm;
    else if (commCur === 'CDF') totalCommissionCDF += comm;
  }

  const inferredType: BordereauType =
    input.type ||
    (distinctCategories.size === 1
      ? ((Array.from(distinctCategories)[0] as BordereauType) || 'mixte')
      : 'mixte');

  const inferredCurrency: Bordereau['currency'] =
    totalAmountUSD > 0 && totalAmountCDF > 0
      ? 'MIXTE'
      : totalAmountCDF > 0
        ? 'CDF'
        : 'USD';

  const now = Date.now();
  const bordereau: Bordereau = {
    id: generateId('bordereau'),
    bordereauNumber: generateBordereauNumber(),
    agencyId: input.agencyId.trim(),
    agencyName: input.agencyName.trim() || 'Agence',
    type: inferredType,
    currency: inferredCurrency,
    totalAmountUSD,
    totalAmountCDF,
    totalCommissionUSD,
    totalCommissionCDF,
    operationIds: ops.map((o) => o.id),
    operationNumbers: ops.map((o) => o.operationNumber),
    status: 'prepare',
    preparedByUid: actor.uid,
    preparedByName: actor.displayName,
    preparedAt: now,
    recipientName: input.recipientName?.trim() || null,
    recipientAgencyOrService: input.recipientAgencyOrService?.trim() || null,
    printedCount: 0,
    lastPrintedAt: null,
    notes: input.notes?.trim() || null,
    syncStatus: 'pending',
    lastSyncError: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.transaction('rw', db.bordereaux, db.operations, db.syncQueue, async () => {
    await db.bordereaux.put(bordereau);
    await enqueueBordereauSync(bordereau.id, 'create');

    for (const op of ops) {
      const history: OperationStepEvent[] = Array.isArray(op.stepHistory)
        ? [...op.stepHistory]
        : [];
      history.push({
        id: generateId('step'),
        step: 'bordereau',
        label: `Rattachée au bordereau ${bordereau.bordereauNumber} par ${actor.displayName}`,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        timestamp: now,
      });
      await db.operations.update(op.id, {
        bordereauId: bordereau.id,
        bordereauNumber: bordereau.bordereauNumber,
        stepHistory: history,
        updatedAt: now,
        syncStatus: 'pending',
      });
      await enqueueOperationSync(op.id);
    }
  });

  await recordAuditLog({
    action: 'Préparation de bordereau opérationnel',
    category: 'operations',
    severity: 'info',
    details: `${bordereau.bordereauNumber} préparé par ${actor.displayName} (${ops.length} opération(s)).`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: bordereau.agencyId,
    agencyName: bordereau.agencyName,
  });

  return bordereau;
}

export async function transmitBordereau(
  bordereauId: string,
  params: {
    recipientName: string;
    recipientAgencyOrService?: string;
    notes?: string;
  },
  actor: AppUser,
): Promise<Bordereau> {
  assertOperationPermission(actor, 'op.transmit_bordereau');
  const bordereau = await db.bordereaux.get(bordereauId);
  if (!bordereau) throw new Error('Bordereau introuvable.');
  if (bordereau.status === 'annule') {
    throw new Error('Impossible de transmettre un bordereau annulé.');
  }
  if (!params.recipientName || !params.recipientName.trim()) {
    throw new Error('Le destinataire de transmission est obligatoire.');
  }

  const now = Date.now();
  await db.transaction('rw', db.bordereaux, db.syncQueue, async () => {
    await db.bordereaux.update(bordereauId, {
      status: 'transmis',
      transmittedByUid: actor.uid,
      transmittedByName: actor.displayName,
      transmittedAt: now,
      recipientName: params.recipientName.trim(),
      recipientAgencyOrService:
        params.recipientAgencyOrService?.trim() || bordereau.recipientAgencyOrService || null,
      notes: params.notes?.trim() || bordereau.notes || null,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueBordereauSync(bordereauId, 'update');
  });

  await recordAuditLog({
    action: 'Transmission de bordereau',
    category: 'operations',
    severity: 'info',
    details: `${bordereau.bordereauNumber} transmis par ${actor.displayName} à ${params.recipientName.trim()}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: bordereau.agencyId,
    agencyName: bordereau.agencyName,
  });

  return (await db.bordereaux.get(bordereauId))!;
}

export async function confirmBordereauReception(
  bordereauId: string,
  notes: string | undefined,
  actor: AppUser,
): Promise<Bordereau> {
  if (
    !hasOperationPermission(actor, 'op.supervise_validate') &&
    !hasOperationPermission(actor, 'op.confirm_handover')
  ) {
    throw new Error(
      'Permission refusée : validation ou confirmation de remise requise pour accuser réception du bordereau.',
    );
  }
  const bordereau = await db.bordereaux.get(bordereauId);
  if (!bordereau) throw new Error('Bordereau introuvable.');

  const now = Date.now();
  await db.transaction('rw', db.bordereaux, db.syncQueue, async () => {
    await db.bordereaux.update(bordereauId, {
      status: 'recu_confirme',
      receivedByUid: actor.uid,
      receivedByName: actor.displayName,
      receivedAt: now,
      notes: notes?.trim() || bordereau.notes || null,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueBordereauSync(bordereauId, 'update');
  });

  return (await db.bordereaux.get(bordereauId))!;
}

export async function recordBordereauPrint(
  bordereauId: string,
  actor: AppUser,
): Promise<Bordereau> {
  assertOperationPermission(actor, 'op.print_bordereaux');
  const bordereau = await db.bordereaux.get(bordereauId);
  if (!bordereau) throw new Error('Bordereau introuvable.');

  const now = Date.now();
  await db.transaction('rw', db.bordereaux, db.syncQueue, async () => {
    await db.bordereaux.update(bordereauId, {
      printedCount: (bordereau.printedCount || 0) + 1,
      lastPrintedAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueBordereauSync(bordereauId, 'update');
  });

  return (await db.bordereaux.get(bordereauId))!;
}

export async function listBordereauxForUser(
  user: AppUser | null,
  agencyFilter?: string | null,
): Promise<Bordereau[]> {
  if (!user) return [];
  const all = await db.bordereaux.orderBy('createdAt').reverse().toArray();
  const isGlobal =
    user.role === 'directeur_general' || user.role === 'administrateur_systeme';

  const targetAgency =
    agencyFilter && agencyFilter !== 'all'
      ? agencyFilter
      : !isGlobal && user.agencyId
        ? user.agencyId
        : null;

  if (!targetAgency) return all;
  return all.filter(
    (b) =>
      b.agencyId === targetAgency ||
      b.preparedByUid === user.uid ||
      b.transmittedByUid === user.uid,
  );
}
