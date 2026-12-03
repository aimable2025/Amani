import { db, type LocalCashSession } from '../lib/db';
import type { AppUser } from '../types/auth';
import type { CurrencyCode } from '../types/financialSupervision';
import { assertAgencyIsOperational } from './AgencyDatabaseService';
import { raiseFinancialAnomaly } from './AnomalyDetectionService';
import { recordAuditLog } from './AuditService';
import { buildFinancialReference, formatMoney, roundCurrency } from './FinancialLedgerService';
import { hasOperationPermission } from './OperationPermissionService';

export interface OpenCashSessionInput {
  agencyId: string;
  agencyName: string;
  currency: CurrencyCode;
  openingBalance: number;
  openingBilletageId?: string | null;
  notes?: string | null;
}

export interface CloseCashSessionInput {
  sessionId: string;
  countedClosingBalance: number;
  closingBilletageId?: string | null;
  varianceJustification?: string | null;
  notes?: string | null;
}

export interface SessionTheoreticalSummary {
  openingBalance: number;
  cashInflows: number;
  cashOutflows: number;
  netCashDelta: number;
  expectedClosingBalance: number;
  movementsCount: number;
}

export interface ConsolidatedLiquiditySummary {
  physicalCashUSD: number;
  physicalCashCDF: number;
  virtualCreditUSD: number;
  virtualCreditCDF: number;
  openSessionsCount: number;
  pendingCloseSessionsCount: number;
  source: 'ledger_stocks' | 'cash_sessions' | 'latest_billetage' | 'none';
}

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cs_${crypto.randomUUID()}`;
  }
  return `cs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function enqueueCashSessionSync(
  sessionId: string,
  operation: 'create' | 'update',
  now: number,
): Promise<void> {
  const existing = await db.syncQueue
    .where('status')
    .anyOf('pending', 'processing')
    .filter((item) => item.entity === 'cashSession' && item.entityId === sessionId)
    .first();
  if (existing?.id !== undefined) {
    await db.syncQueue.update(existing.id, {
      operation: existing.operation === 'create' ? 'create' : operation,
      updatedAt: now,
    });
    return;
  }
  await db.syncQueue.add({
    entity: 'cashSession',
    entityId: sessionId,
    operation,
    attempts: 0,
    lastError: null,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });
}

function isGlobalCashSupervisor(user: AppUser | null | undefined): boolean {
  return Boolean(
    user && (user.role === 'directeur_general' || user.role === 'administrateur_systeme'),
  );
}

export async function getAuthorizedCashSessions(
  user: AppUser | null | undefined,
): Promise<LocalCashSession[]> {
  if (!user || user.role === 'client' || user.role === 'abonne') {
    return [];
  }
  const all = await db.cashSessions.toArray();
  if (isGlobalCashSupervisor(user)) {
    return all.sort((a, b) => b.openedAt - a.openedAt);
  }
  if (user.role === 'administrateur_agence') {
    if (!user.agencyId) return [];
    return all
      .filter((s) => s.agencyId === user.agencyId)
      .sort((a, b) => b.openedAt - a.openedAt);
  }
  return all
    .filter((s) => s.cashierUid === user.uid || (user.agencyId && s.agencyId === user.agencyId))
    .sort((a, b) => b.openedAt - a.openedAt);
}

export async function computeSessionTheoreticalBalance(
  session: Pick<
    LocalCashSession,
    'cashierUid' | 'agencyId' | 'currency' | 'openingBalance' | 'openedAt' | 'closedAt'
  >,
): Promise<SessionTheoreticalSummary> {
  const endWindow = session.closedAt ?? Date.now();
  const entries = await db.financialLedger
    .where('agentId')
    .equals(session.cashierUid)
    .filter(
      (e) =>
        e.currency === session.currency &&
        e.createdAt >= session.openedAt &&
        e.createdAt <= endWindow &&
        e.syncLifecycle !== 'rejetee' &&
        e.syncLifecycle !== 'en_conflit',
    )
    .toArray();

  let cashInflows = 0;
  let cashOutflows = 0;
  for (const e of entries) {
    if (e.physicalCashDelta > 0) {
      cashInflows = roundCurrency(cashInflows + e.physicalCashDelta);
    } else if (e.physicalCashDelta < 0) {
      cashOutflows = roundCurrency(cashOutflows + Math.abs(e.physicalCashDelta));
    }
  }
  const netCashDelta = roundCurrency(cashInflows - cashOutflows);
  const expectedClosingBalance = roundCurrency(session.openingBalance + netCashDelta);

  return {
    openingBalance: roundCurrency(session.openingBalance),
    cashInflows,
    cashOutflows,
    netCashDelta,
    expectedClosingBalance,
    movementsCount: entries.length,
  };
}

export async function openCashSession(
  input: OpenCashSessionInput,
  actor: AppUser,
): Promise<LocalCashSession> {
  if (!actor || actor.role === 'client' || actor.role === 'abonne') {
    throw new Error('Accès refusé : rôle non autorisé pour ouvrir une session de caisse.');
  }
  const effectiveAgencyId = isGlobalCashSupervisor(actor)
    ? input.agencyId
    : actor.agencyId || input.agencyId;
  if (!effectiveAgencyId) {
    throw new Error("Une agence valide est requise pour ouvrir une session de caisse.");
  }

  await assertAgencyIsOperational(effectiveAgencyId);

  const openingBalance = roundCurrency(Number(input.openingBalance));
  if (!Number.isFinite(openingBalance) || openingBalance < 0) {
    throw new Error("Le solde d'ouverture de caisse doit être positif ou nul.");
  }

  const existingOpen = await db.cashSessions
    .where('cashierUid')
    .equals(actor.uid)
    .filter(
      (s) =>
        s.agencyId === effectiveAgencyId &&
        s.currency === input.currency &&
        s.status === 'ouverte',
    )
    .first();

  if (existingOpen) {
    throw new Error(
      `Une session de caisse ${input.currency} est déjà ouverte (${existingOpen.reference}). Clôturez-la avant d'en ouvrir une nouvelle.`,
    );
  }

  const now = Date.now();
  const session: LocalCashSession = {
    id: generateSessionId(),
    reference: buildFinancialReference('CAI'),
    agencyId: effectiveAgencyId,
    agencyName: input.agencyName || effectiveAgencyId,
    cashierUid: actor.uid,
    cashierName: actor.displayName || actor.email || actor.uid,
    currency: input.currency,
    openingBalance,
    openingBilletageId: input.openingBilletageId ?? null,
    expectedClosingBalance: openingBalance,
    countedClosingBalance: null,
    closingBilletageId: null,
    varianceAmount: null,
    varianceJustification: null,
    status: 'ouverte',
    openedAt: now,
    closedAt: null,
    validatedByUid: null,
    validatedByName: null,
    validatedAt: null,
    notes: input.notes?.trim() || null,
    syncStatus: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  await db.transaction('rw', db.cashSessions, db.syncQueue, async () => {
    await db.cashSessions.put(session);
    await enqueueCashSessionSync(session.id, 'create', now);
  });

  await recordAuditLog({
    action: 'Ouverture session de caisse',
    category: 'billetage',
    severity: 'info',
    details: `Session ${session.reference} ouverte en ${session.currency} avec ${formatMoney(openingBalance, session.currency)}.`,
    actorName: actor.displayName || 'Utilisateur',
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: session.agencyId,
    agencyName: session.agencyName,
    metadata: {
      sessionId: session.id,
      reference: session.reference,
      currency: session.currency,
      openingBalance,
    },
  });

  return session;
}

export async function closeCashSession(
  input: CloseCashSessionInput,
  actor: AppUser,
): Promise<LocalCashSession> {
  const existing = await db.cashSessions.get(input.sessionId);
  if (!existing) {
    throw new Error('Session de caisse introuvable.');
  }
  if (existing.status !== 'ouverte') {
    throw new Error(`Cette session est déjà au statut « ${existing.status} ».`);
  }

  const isGlobal = isGlobalCashSupervisor(actor);
  const sameAgencyAdmin =
    actor.role === 'administrateur_agence' && actor.agencyId === existing.agencyId;
  if (!isGlobal && !sameAgencyAdmin && existing.cashierUid !== actor.uid) {
    throw new Error('Accès refusé : vous ne pouvez clôturer que votre propre session de caisse.');
  }

  const counted = roundCurrency(Number(input.countedClosingBalance));
  if (!Number.isFinite(counted) || counted < 0) {
    throw new Error('Le montant physique compté à la fermeture est invalide.');
  }

  const now = Date.now();
  const theoretical = await computeSessionTheoreticalBalance({
    ...existing,
    closedAt: now,
  });
  const variance = roundCurrency(counted - theoretical.expectedClosingBalance);
  const hasVariance = Math.abs(variance) >= 0.01;

  if (hasVariance && !input.varianceJustification?.trim()) {
    throw new Error(
      `Un écart de ${formatMoney(variance, existing.currency)} est détecté entre la caisse théorique (${formatMoney(theoretical.expectedClosingBalance, existing.currency)}) et le comptage (${formatMoney(counted, existing.currency)}). Une justification écrite est obligatoire.`,
    );
  }

  const nextStatus: LocalCashSession['status'] = hasVariance
    ? 'ecart_signale'
    : 'fermee_en_attente';

  const updated: LocalCashSession = {
    ...existing,
    expectedClosingBalance: theoretical.expectedClosingBalance,
    countedClosingBalance: counted,
    closingBilletageId: input.closingBilletageId ?? null,
    varianceAmount: variance,
    varianceJustification: input.varianceJustification?.trim() || null,
    status: nextStatus,
    closedAt: now,
    notes: input.notes?.trim() || existing.notes || null,
    syncStatus: 'pending',
    updatedAt: now,
  };

  await db.transaction('rw', db.cashSessions, db.syncQueue, async () => {
    await db.cashSessions.put(updated);
    await enqueueCashSessionSync(updated.id, 'update', now);
  });

  if (hasVariance) {
    await raiseFinancialAnomaly({
      dedupKey: `cash-session-variance:${updated.id}`,
      anomalyType: 'ecart_inventaire',
      severity: Math.abs(variance) >= (updated.currency === 'USD' ? 50 : 125000) ? 'critique' : 'elevee',
      agentId: updated.cashierUid,
      agentName: updated.cashierName,
      agencyId: updated.agencyId,
      agencyName: updated.agencyName,
      currency: updated.currency,
      expectedAmount: theoretical.expectedClosingBalance,
      observedAmount: counted,
      discrepancyAmount: variance,
      title: `Écart de clôture de caisse (${updated.reference})`,
      description: `Écart constaté : ${formatMoney(variance, updated.currency)}. Justification : ${updated.varianceJustification}`,
    });
  }

  await recordAuditLog({
    action: hasVariance ? 'Clôture caisse avec écart signalé' : 'Clôture session de caisse',
    category: 'billetage',
    severity: hasVariance ? 'warning' : 'info',
    details: `Session ${updated.reference} clôturée : attendu ${formatMoney(theoretical.expectedClosingBalance, updated.currency)}, compté ${formatMoney(counted, updated.currency)}, écart ${formatMoney(variance, updated.currency)}.`,
    actorName: actor.displayName || 'Utilisateur',
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: updated.agencyId,
    agencyName: updated.agencyName,
    metadata: {
      sessionId: updated.id,
      expected: theoretical.expectedClosingBalance,
      counted,
      variance,
    },
  });

  return updated;
}

export async function validateCashSession(
  sessionId: string,
  validationNotes: string,
  supervisor: AppUser,
): Promise<LocalCashSession> {
  const existing = await db.cashSessions.get(sessionId);
  if (!existing) {
    throw new Error('Session de caisse introuvable.');
  }
  if (existing.status === 'ouverte') {
    throw new Error("La session doit d'abord être clôturée par le caissier avant validation.");
  }
  if (existing.status === 'validee') {
    throw new Error('Cette session de caisse est déjà validée et scellée.');
  }

  // Principe des 4 yeux : le caissier qui a géré la caisse ne peut pas valider sa propre clôture
  if (existing.cashierUid === supervisor.uid) {
    throw new Error(
      'Principe des 4 yeux : le caissier ne peut pas valider sa propre clôture de caisse.',
    );
  }

  const isGlobal = isGlobalCashSupervisor(supervisor);
  const isAgencySup =
    supervisor.role === 'administrateur_agence' && supervisor.agencyId === existing.agencyId;
  const hasSupervisePerm =
    hasOperationPermission(supervisor, 'op.supervise_validate') &&
    (!supervisor.agencyId || supervisor.agencyId === existing.agencyId);

  if (!isGlobal && !isAgencySup && !hasSupervisePerm) {
    throw new Error(
      "Accès refusé : seul un superviseur d'agence ou la Direction Générale peut sceller une session de caisse.",
    );
  }

  const now = Date.now();
  const updated: LocalCashSession = {
    ...existing,
    status: 'validee',
    validatedByUid: supervisor.uid,
    validatedByName: supervisor.displayName || supervisor.email || supervisor.uid,
    validatedAt: now,
    notes: validationNotes.trim() || existing.notes || null,
    syncStatus: 'pending',
    updatedAt: now,
  };

  await db.transaction('rw', db.cashSessions, db.syncQueue, async () => {
    await db.cashSessions.put(updated);
    await enqueueCashSessionSync(updated.id, 'update', now);
  });

  await recordAuditLog({
    action: 'Validation et scellement session de caisse',
    category: 'billetage',
    severity: 'info',
    details: `Session ${updated.reference} validée par ${updated.validatedByName} (${formatMoney(updated.countedClosingBalance ?? 0, updated.currency)}).`,
    actorName: supervisor.displayName || 'Superviseur',
    actorRole: supervisor.role,
    actorUid: supervisor.uid,
    agencyId: updated.agencyId,
    agencyName: updated.agencyName,
    metadata: {
      sessionId: updated.id,
      cashierUid: updated.cashierUid,
      variance: updated.varianceAmount ?? 0,
    },
  });

  return updated;
}

/**
 * Calcule la liquidité consolidée réelle (sans jamais additionner les anciens billetages personnels/historiques).
 * Priorité : stocks comptables réels (`agentFundStocks`) + sessions de caisse actives non couvertes.
 */
export async function computeConsolidatedAgencyLiquidity(
  agencyIdFilter?: string | null,
): Promise<ConsolidatedLiquiditySummary> {
  const [stocks, sessions, billetages] = await Promise.all([
    db.agentFundStocks.toArray(),
    db.cashSessions.toArray(),
    db.billetages.toArray(),
  ]);

  const scopedStocks = agencyIdFilter
    ? stocks.filter((s) => s.agencyId === agencyIdFilter)
    : stocks;
  const scopedSessions = agencyIdFilter
    ? sessions.filter((s) => s.agencyId === agencyIdFilter)
    : sessions;

  const openSessionsCount = scopedSessions.filter((s) => s.status === 'ouverte').length;
  const pendingCloseSessionsCount = scopedSessions.filter(
    (s) => s.status === 'fermee_en_attente' || s.status === 'ecart_signale',
  ).length;

  let virtualCreditUSD = 0;
  let virtualCreditCDF = 0;
  let stockCashUSD = 0;
  let stockCashCDF = 0;

  for (const s of scopedStocks) {
    if (s.currency === 'USD') {
      stockCashUSD = roundCurrency(stockCashUSD + (s.physicalCashAvailable || 0));
      virtualCreditUSD = roundCurrency(virtualCreditUSD + (s.virtualCreditAvailable || 0));
    } else if (s.currency === 'CDF') {
      stockCashCDF = roundCurrency(stockCashCDF + (s.physicalCashAvailable || 0));
      virtualCreditCDF = roundCurrency(virtualCreditCDF + (s.virtualCreditAvailable || 0));
    }
  }

  if (scopedStocks.length > 0) {
    return {
      physicalCashUSD: stockCashUSD,
      physicalCashCDF: stockCashCDF,
      virtualCreditUSD,
      virtualCreditCDF,
      openSessionsCount,
      pendingCloseSessionsCount,
      source: 'ledger_stocks',
    };
  }

  // Fallback sur la dernière session active/validée par couple (agencyId, cashierUid, currency)
  if (scopedSessions.length > 0) {
    const latestPerKey = new Map<string, LocalCashSession>();
    for (const s of [...scopedSessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
      const k = `${s.agencyId}_${s.cashierUid}_${s.currency}`;
      if (!latestPerKey.has(k)) {
        latestPerKey.set(k, s);
      }
    }
    let sessionUsd = 0;
    let sessionCdf = 0;
    for (const s of latestPerKey.values()) {
      const val = s.countedClosingBalance ?? s.expectedClosingBalance ?? s.openingBalance ?? 0;
      if (s.currency === 'USD') sessionUsd = roundCurrency(sessionUsd + val);
      if (s.currency === 'CDF') sessionCdf = roundCurrency(sessionCdf + val);
    }
    return {
      physicalCashUSD: sessionUsd,
      physicalCashCDF: sessionCdf,
      virtualCreditUSD: 0,
      virtualCreditCDF: 0,
      openSessionsCount,
      pendingCloseSessionsCount,
      source: 'cash_sessions',
    };
  }

  // Dernier repli : dernier billetage professionnel non annulé par (agencyId, userId, currency)
  const scopedBusinessBilletages = billetages
    .filter(
      (b) =>
        b.type === 'business' &&
        b.status !== 'cancelled' &&
        (!agencyIdFilter || b.agencyId === agencyIdFilter),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (scopedBusinessBilletages.length > 0) {
    const latestPerUserCurrency = new Map<string, number>();
    let bilUsd = 0;
    let bilCdf = 0;
    for (const b of scopedBusinessBilletages) {
      const key = `${b.agencyId || 'central'}_${b.userId}_${b.currency}`;
      if (latestPerUserCurrency.has(key)) continue;
      const val = b.calculatedTotal || b.declaredAmount || 0;
      latestPerUserCurrency.set(key, val);
      if (b.currency === 'USD') bilUsd = roundCurrency(bilUsd + val);
      if (b.currency === 'CDF') bilCdf = roundCurrency(bilCdf + val);
    }
    return {
      physicalCashUSD: bilUsd,
      physicalCashCDF: bilCdf,
      virtualCreditUSD: 0,
      virtualCreditCDF: 0,
      openSessionsCount,
      pendingCloseSessionsCount,
      source: 'latest_billetage',
    };
  }

  return {
    physicalCashUSD: 0,
    physicalCashCDF: 0,
    virtualCreditUSD: 0,
    virtualCreditCDF: 0,
    openSessionsCount,
    pendingCloseSessionsCount,
    source: 'none',
  };
}
