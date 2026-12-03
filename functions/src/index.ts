import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';

initializeApp();

const firestore = getFirestore();
const authAdmin = getAuth();

const REVOKED_ACCOUNT_STATUSES = new Set(['suspended', 'disabled', 'rejected']);

/**
 * Synchronise automatiquement les Custom Claims Firebase Auth (`role`, `agencyId`, `isApproved`, `status`)
 * à chaque modification de `/users/{uid}` et révoque les jetons si le compte est suspendu,
 * désactivé ou rejeté.
 */
export const syncUserCustomClaims = onDocumentWritten(
  {
    document: 'users/{uid}',
    region: 'africa-south1',
  },
  async (event) => {
    const uid = event.params.uid;
    const afterData = event.data?.after.data();
    const beforeData = event.data?.before.data();

    if (!afterData) {
      // Document supprimé : désactiver le compte Auth par sécurité
      try {
        await authAdmin.updateUser(uid, { disabled: true });
        await authAdmin.revokeRefreshTokens(uid);
      } catch {
        // Utilisateur Auth déjà inexistant
      }
      return;
    }

    const role = typeof afterData.role === 'string' ? afterData.role : 'client';
    const agencyId = typeof afterData.agencyId === 'string' ? afterData.agencyId : null;
    const status = typeof afterData.status === 'string' ? afterData.status : 'pending';
    const isApproved = afterData.isApproved === true;

    try {
      await authAdmin.setCustomUserClaims(uid, {
        role,
        agencyId,
        status,
        isApproved,
        admin: role === 'administrateur_systeme' && status === 'active' && isApproved,
      });

      const shouldDisable = REVOKED_ACCOUNT_STATUSES.has(status);
      const wasRevoked = beforeData && REVOKED_ACCOUNT_STATUSES.has(String(beforeData.status || ''));

      if (shouldDisable) {
        await authAdmin.updateUser(uid, { disabled: true });
        await authAdmin.revokeRefreshTokens(uid);
      } else if (wasRevoked && status === 'active' && isApproved) {
        await authAdmin.updateUser(uid, { disabled: false });
      }
    } catch (error) {
      console.error(`[Ets AMANI Functions] Échec syncUserCustomClaims pour ${uid}:`, error);
    }
  }
);

/**
 * Miroir d'audit serveur immuable sur création/clôture des opérations de service.
 */
export const mirrorOperationAuditEvent = onDocumentWritten(
  {
    document: 'operations/{operationId}',
    region: 'africa-south1',
  },
  async (event) => {
    const afterData = event.data?.after.data();
    const beforeData = event.data?.before.data();
    if (!afterData) return;

    const prevState = beforeData?.workflowState || beforeData?.status || null;
    const nextState = afterData.workflowState || afterData.status || 'cree';
    if (prevState === nextState) return;

    await firestore.collection('auditLogs').add({
      action: `Transition opération ${afterData.operationNumber || event.params.operationId}`,
      category: 'operations',
      severity: nextState === 'annulee' || nextState === 'litige' ? 'warning' : 'info',
      details: `État workflow : ${prevState || 'nouveau'} -> ${nextState}.`,
      actorName: afterData.validatedByName || afterData.executedByName || afterData.createdByName || 'Serveur',
      actorRole: 'system',
      actorUid: afterData.validatedByUid || afterData.executedByUid || afterData.createdBy || null,
      agencyId: afterData.agencyId || null,
      agencyName: afterData.agencyName || null,
      source: 'cloud_function_trigger',
      createdAtClient: Date.now(),
      timestamp: FieldValue.serverTimestamp(),
    });
  }
);

/**
 * Miroir d'audit serveur immuable sur les sessions de caisse (ouverture, clôture, validation, écart).
 */
export const mirrorCashSessionAuditEvent = onDocumentWritten(
  {
    document: 'cashSessions/{sessionId}',
    region: 'africa-south1',
  },
  async (event) => {
    const afterData = event.data?.after.data();
    const beforeData = event.data?.before.data();
    if (!afterData) return;

    const prevStatus = beforeData?.status || null;
    const nextStatus = afterData.status || 'ouverte';
    if (prevStatus === nextStatus) return;

    await firestore.collection('auditLogs').add({
      action: `Session de caisse ${afterData.reference || event.params.sessionId} (${nextStatus})`,
      category: 'billetage',
      severity: nextStatus === 'ecart_signale' ? 'warning' : 'info',
      details: `Caissier : ${afterData.cashierName || afterData.cashierUid} · Devise ${afterData.currency} · Statut ${prevStatus || 'nouveau'} -> ${nextStatus}.`,
      actorName: afterData.validatedByName || afterData.cashierName || 'Serveur',
      actorRole: 'system',
      actorUid: afterData.validatedByUid || afterData.cashierUid || null,
      agencyId: afterData.agencyId || null,
      agencyName: afterData.agencyName || null,
      source: 'cloud_function_trigger',
      createdAtClient: Date.now(),
      timestamp: FieldValue.serverTimestamp(),
    });
  }
);

/**
 * Journalisation serveur automatique à la détection de toute anomalie financière.
 */
export const mirrorFinancialAnomalyAuditEvent = onDocumentCreated(
  {
    document: 'financialAnomalies/{anomalyId}',
    region: 'africa-south1',
  },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    await firestore.collection('auditLogs').add({
      action: `Anomalie financière détectée : ${data.reference || event.params.anomalyId}`,
      category: 'finance',
      severity: data.severity === 'critique' || data.severity === 'elevee' ? 'critical' : 'warning',
      details: `${data.title || 'Anomalie'} — ${data.description || ''}`,
      actorName: data.agentName || 'Moteur de supervision',
      actorRole: 'system',
      actorUid: data.agentId || null,
      agencyId: data.agencyId || null,
      agencyName: data.agencyName || null,
      source: 'cloud_function_trigger',
      createdAtClient: Date.now(),
      timestamp: FieldValue.serverTimestamp(),
    });
  }
);
