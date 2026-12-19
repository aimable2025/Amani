import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db';
import {
  markVirtualTransactionAsServed,
  recordAgentTransaction,
} from '../AgentTransactionService';
import { buildStockId } from '../FinancialLedgerService';
import { allocateInitialEndowment } from '../FundAllocationService';
import {
  approveReplenishmentRequest,
  cancelReplenishmentRequest,
  markReplenishmentInProgress,
  rejectReplenishmentRequest,
  serveReplenishmentRequest,
  submitReplenishmentRequest,
} from '../ReplenishmentService';
import {
  AGENT_GOMA_1,
  AGENT_GOMA_2,
  DG_USER,
  resetFinancialTestDatabase,
} from './testHelpers';

const AGENT_TARGET = {
  uid: AGENT_GOMA_1.uid,
  displayName: AGENT_GOMA_1.displayName,
  agencyId: 'ag-goma-1',
  agencyName: 'Agence Goma Centre',
};

describe('Transactions Agent (Dépôt / Retrait / Virtuel) & Commandes Ravitaillement (Agent → DG)', () => {
  beforeEach(async () => {
    await resetFinancialTestDatabase();
  });

  it('enregistre Dépôt, Retrait et Virtuel avec téléphones expéditeur/bénéficiaire et horodatage sans marquer le virtuel servi automatiquement', async () => {
    await allocateInitialEndowment({
      targetAgent: AGENT_TARGET,
      currency: 'USD',
      initialPhysicalCash: 1000,
      initialVirtualCredit: 1000,
      centralFundingSource: 'Coffre Central DG',
      reason: 'Dotation ouverture',
      actor: DG_USER,
    });

    const tsDepot = Date.now() - 10_000;
    const depot = await recordAgentTransaction({
      transactionType: 'depot_client',
      operator: 'vodacom',
      currency: 'USD',
      amount: 150,
      senderPhone: '+243810000001',
      beneficiaryPhone: '+243810000002',
      externalOperatorRef: 'MP-DEP-100',
      deviceTimestamp: tsDepot,
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
      forceOffline: true,
    });

    expect(depot.transaction.senderPhone).toBe('+243810000001');
    expect(depot.transaction.beneficiaryPhone).toBe('+243810000002');
    expect(depot.transaction.externalOperatorRef).toBe('MP-DEP-100');
    expect(depot.transaction.deviceTimestamp).toBe(tsDepot);
    expect(depot.transaction.syncStatus).toBe('pending');

    const retrait = await recordAgentTransaction({
      transactionType: 'retrait_client',
      operator: 'airtel',
      currency: 'USD',
      amount: 80,
      senderPhone: '+243990000001',
      beneficiaryPhone: '+243990000002',
      externalOperatorRef: 'AT-RET-200',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
      forceOffline: true,
    });

    expect(retrait.transaction.senderPhone).toBe('+243990000001');
    expect(retrait.transaction.beneficiaryPhone).toBe('+243990000002');

    // Même si un appelant essaie de passer 'servi', un virtuel créé ne doit JAMAIS être marqué servi automatiquement
    const virtuel = await recordAgentTransaction({
      transactionType: 'transaction_virtuelle',
      operator: 'orange',
      currency: 'USD',
      amount: 120,
      senderPhone: '+243840000001',
      beneficiaryPhone: '+243840000002',
      virtualDirection: 'recu',
      virtualServiceStatus: 'servi',
      externalOperatorRef: 'OM-VIR-300',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
      forceOffline: true,
    });

    expect(virtuel.transaction.virtualServiceStatus).toBe('recu');
    expect(virtuel.transaction.servedByUid ?? null).toBeNull();
    expect(virtuel.transaction.servedAt ?? null).toBeNull();
    expect(virtuel.transaction.serviceHistory?.length).toBe(1);
  });

  it('marque une transaction virtuelle comme servie de façon traçable, bloque les autres agents et empêche le double service', async () => {
    await allocateInitialEndowment({
      targetAgent: AGENT_TARGET,
      currency: 'CDF',
      initialPhysicalCash: 200000,
      initialVirtualCredit: 500000,
      centralFundingSource: 'Coffre Central DG CDF',
      reason: 'Dotation CDF',
      actor: DG_USER,
    });

    const virtuel = await recordAgentTransaction({
      transactionType: 'transaction_virtuelle',
      operator: 'vodacom',
      currency: 'CDF',
      amount: 50000,
      senderPhone: '+243812345678',
      beneficiaryPhone: '+243823456789',
      virtualDirection: 'recu',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
      forceOffline: true,
    });

    // Un autre agent ne peut pas servir la transaction virtuelle d'un collègue
    await expect(
      markVirtualTransactionAsServed({
        transactionId: virtuel.transaction.id,
        serviceNote: 'Tentative collègue',
        actor: AGENT_GOMA_2,
        forceOffline: true,
      }),
    ).rejects.toThrow(/Permission refusée/i);

    const served = await markVirtualTransactionAsServed({
      transactionId: virtuel.transaction.id,
      serviceNote: 'Remis en espèces au bénéficiaire',
      actor: AGENT_GOMA_1,
      forceOffline: true,
    });

    expect(served.virtualServiceStatus).toBe('servi');
    expect(served.servedByUid).toBe(AGENT_GOMA_1.uid);
    expect(served.servedByName).toBe(AGENT_GOMA_1.displayName);
    expect(served.servedAt).toBeTypeOf('number');
    expect(served.serviceNote).toBe('Remis en espèces au bénéficiaire');
    expect(served.serviceHistory?.length).toBe(2);
    expect(served.serviceHistory?.[1].fromStatus).toBe('recu');
    expect(served.serviceHistory?.[1].toStatus).toBe('servi');

    // Double service bloqué
    await expect(
      markVirtualTransactionAsServed({
        transactionId: virtuel.transaction.id,
        serviceNote: 'Deuxième tentative',
        actor: AGENT_GOMA_1,
        forceOffline: true,
      }),
    ).rejects.toThrow(/déjà marquée comme servie/i);
  });

  it('distingue strictement approbation et ravitaillement effectif (servie) sans double crédit', async () => {
    await allocateInitialEndowment({
      targetAgent: AGENT_TARGET,
      currency: 'USD',
      initialPhysicalCash: 100,
      initialVirtualCredit: 100,
      centralFundingSource: 'Trésorerie DG',
      reason: 'Dotation initiale',
      actor: DG_USER,
    });

    const req = await submitReplenishmentRequest({
      requestType: 'credit_virtuel',
      currency: 'USD',
      requestedAmount: 500,
      operator: 'vodacom',
      reason: 'Pic de retraits M-Pesa',
      urgency: 'urgente',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
    });

    expect(req.status).toBe('en_attente');
    expect(req.recipientRole).toBe('directeur_general');
    expect(req.servedByUid ?? null).toBeNull();

    // Étape 1 : Approbation sans crédit immédiat (flux DG en 2 étapes)
    const approved = await approveReplenishmentRequest({
      requestId: req.id,
      centralFundingSource: 'Trésorerie Centrale DG',
      decisionNote: 'Approuvée, décaissement à préparer',
      creditStockImmediately: false,
      supervisor: DG_USER,
    });

    expect(approved.request.status).toBe('approuvee');
    expect(approved.entry).toBeNull();
    expect(approved.request.linkedLedgerEntryId ?? null).toBeNull();
    const stockAfterApprove = await db.agentFundStocks.get(buildStockId(AGENT_GOMA_1.uid, 'USD'));
    expect(stockAfterApprove?.virtualCreditAvailable).toBe(100);

    // Étape 2 : Mise en cours de traitement
    const inProgress = await markReplenishmentInProgress({
      requestId: req.id,
      note: 'Transfert flotte en préparation',
      supervisor: DG_USER,
    });
    expect(inProgress.status).toBe('en_examen');

    // Auto-service interdit par l'agent demandeur
    await expect(
      serveReplenishmentRequest({
        requestId: req.id,
        centralFundingSource: 'Trésorerie Centrale DG',
        serviceNote: 'Tentative auto-service',
        supervisor: AGENT_GOMA_1,
      }),
    ).rejects.toThrow(/auto-validation interdite/i);

    // Étape 3 : Ravitaillement effectif (statut servie + crédit unique)
    const served = await serveReplenishmentRequest({
      requestId: req.id,
      centralFundingSource: 'Trésorerie Centrale DG',
      serviceNote: 'Float Vodacom transféré et confirmé',
      supervisor: DG_USER,
    });

    expect(served.request.status).toBe('servie');
    expect(served.request.servedByUid).toBe(DG_USER.uid);
    expect(served.request.servedAt).toBeTypeOf('number');
    expect(served.entry).not.toBeNull();
    expect(served.stock.virtualCreditAvailable).toBe(600);
    expect(served.stock.invariantResidual).toBe(0);

    const lastHist = served.request.history[served.request.history.length - 1];
    expect(lastHist.fromStatus).toBe('en_examen');
    expect(lastHist.toStatus).toBe('servie');

    // Double service bloqué
    await expect(
      serveReplenishmentRequest({
        requestId: req.id,
        centralFundingSource: 'Trésorerie Centrale DG',
        supervisor: DG_USER,
      }),
    ).rejects.toThrow(/déjà marquée comme servie/i);
  });

  it('permet de marquer servie une commande déjà créditée (mode compatibilité) sans double crédit', async () => {
    await allocateInitialEndowment({
      targetAgent: AGENT_TARGET,
      currency: 'USD',
      initialPhysicalCash: 50,
      initialVirtualCredit: 50,
      centralFundingSource: 'Trésorerie DG',
      reason: 'Dotation',
      actor: DG_USER,
    });

    const req = await submitReplenishmentRequest({
      requestType: 'credit_virtuel',
      currency: 'USD',
      requestedAmount: 200,
      operator: 'airtel',
      reason: 'Recharge flotte Airtel',
      urgency: 'normale',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
    });

    // Ancien mode : crédit immédiat
    const approved = await approveReplenishmentRequest({
      requestId: req.id,
      centralFundingSource: 'Trésorerie DG',
      supervisor: DG_USER,
    });
    expect(approved.entry).not.toBeNull();
    expect(approved.stock.virtualCreditAvailable).toBe(250);

    // Le passage à servie ne doit PAS créditer 200 USD une seconde fois
    const served = await serveReplenishmentRequest({
      requestId: req.id,
      serviceNote: 'Confirmé réceptionné par agent',
      supervisor: DG_USER,
    });
    expect(served.request.status).toBe('servie');
    expect(served.entry?.id).toBe(approved.entry?.id);
    const linkedEntries = (await db.financialLedger.toArray()).filter(
      (e) => e.linkedReplenishmentId === req.id,
    );
    expect(linkedEntries).toHaveLength(1);
    expect(served.stock.virtualCreditAvailable).toBe(250);
    expect(served.stock.invariantResidual).toBe(0);
  });

  it('trace fromStatus/toStatus lors du rejet et de l’annulation', async () => {
    const req1 = await submitReplenishmentRequest({
      requestType: 'cash_physique',
      currency: 'CDF',
      requestedAmount: 300000,
      reason: 'Demande caisse CDF',
      urgency: 'normale',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
    });

    const rejected = await rejectReplenishmentRequest({
      requestId: req1.id,
      rejectionReason: 'Stock actuel suffisant',
      supervisor: DG_USER,
    });
    expect(rejected.status).toBe('rejetee');
    expect(rejected.history[rejected.history.length - 1].fromStatus).toBe('en_attente');
    expect(rejected.history[rejected.history.length - 1].toStatus).toBe('rejetee');

    const req2 = await submitReplenishmentRequest({
      requestType: 'mixte',
      currency: 'USD',
      requestedAmount: 400,
      virtualAmountPart: 250,
      cashAmountPart: 150,
      reason: 'Erreur de saisie',
      urgency: 'normale',
      agencyName: 'Agence Goma Centre',
      agent: AGENT_GOMA_1,
    });

    const cancelled = await cancelReplenishmentRequest({
      requestId: req2.id,
      agent: AGENT_GOMA_1,
    });
    expect(cancelled.status).toBe('annulee');
    expect(cancelled.history[cancelled.history.length - 1].fromStatus).toBe('en_attente');
    expect(cancelled.history[cancelled.history.length - 1].toStatus).toBe('annulee');
  });

  it('vérifie les garde-fous statiques de sécurité dans firestore.rules', () => {
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rules).toContain('match /financialTransactions/{txId}');
    expect(rules).toContain('virtualServiceStatus');
    expect(rules).toContain('servedByUid');
    expect(rules).toContain('match /replenishmentRequests/{requestId}');
    expect(rules).toContain("'servie'");
    expect(rules).toContain("'en_examen'");
    expect(rules).toContain('allow delete: if false;');
  });
});
