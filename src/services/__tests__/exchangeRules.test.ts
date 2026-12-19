import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db';
import type { AppUser } from '../../types/auth';
import {
  calculateCommercialMargin,
  calculateVirtualBuySell,
  calculateVirtualExchange,
  validateCalculationAgainstPolicy,
} from '../ExchangeCalculationService';
import {
  buildRateSnapshot,
  publishExchangeRate,
  resolveApplicableExchangeRate,
  saveExchangePolicy,
  updateExchangeRate,
} from '../ExchangeRateService';
import {
  confirmPaymentReceived,
  createServiceOperation,
  declareClientPayment,
  executeServiceOperation,
  recordClientConsentDecision,
  reviseExchangeConditions,
} from '../ServiceOperationWorkflowService';

function makeUser(overrides: Partial<AppUser>): AppUser {
  const now = Date.now();
  return {
    uid: 'u-test',
    displayName: 'Utilisateur Test',
    category: 'agent',
    role: 'agent',
    function: 'agent_virtuel',
    agencyId: 'agence-goma',
    status: 'active',
    isApproved: true,
    permissions: ['op.execute_virtual_exchange', 'op.execute_cash_exchange'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const DG = makeUser({
  uid: 'dg-1',
  displayName: 'Directeur Général',
  category: 'direction',
  role: 'directeur_general',
  agencyId: null,
  permissions: ['*'],
});

const AGENT_GOMA = makeUser({
  uid: 'ag-goma-1',
  displayName: 'Agent Goma',
  agencyId: 'agence-goma',
  permissions: [
    'op.custom_configured',
    'op.execute_virtual_exchange',
    'op.execute_cash_exchange',
    'op.receive_cash',
    'op.confirm_handover',
  ],
});

const CLIENT = makeUser({
  uid: 'cli-1',
  displayName: 'Client Amani',
  category: 'client',
  role: 'client',
  agencyId: 'agence-goma',
  permissions: [],
});

describe('Module Change Virtuel, Achat/Vente & Commissions — Tests métier A à J', () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.operations.clear();
    await db.exchangeRates.clear();
    await db.exchangePolicies.clear();
    await db.broadcasts.clear();
    await db.syncQueue.clear();
    await db.auditLogs.clear();
    await db.agencies.clear();

    const now = Date.now();
    await db.agencies.bulkPut([
      {
        id: 'agence-goma',
        name: 'Agence Goma Centre',
        code: 'GOM',
        country: 'RDC',
        status: 'active',
        syncStatus: 'synced',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'agence-bukavu',
        name: 'Agence Bukavu',
        code: 'BKV',
        country: 'RDC',
        status: 'active',
        syncStatus: 'synced',
        createdAt: now,
        updatedAt: now,
      },
    ]);
  });

  it('Test A — Change virtuel 1 000 USD Airtel -> Orange, commission 0 % -> net 1 000 USD', () => {
    const res = calculateVirtualExchange({
      relationType: 'agent_client',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Orange Money',
      destinationCurrency: 'USD',
      amountSent: 1000,
      commissionRate: 0,
      commissionMode: 'deduit_du_montant',
    });

    expect(res.isCrossCurrency).toBe(false);
    expect(res.isSameNetwork).toBe(false);
    expect(res.commissionAmount).toBe(0);
    expect(res.amountToPay).toBe(1000);
    expect(res.netAmount).toBe(1000);
    expect(res.amountToReceive).toBe(1000);
  });

  it('Test B — Change virtuel 1 000 USD, commission 1,5 % déduite -> commission 15 USD, reçu 985 USD (et mode ajouté = payer 1 015 USD)', () => {
    const deducted = calculateVirtualExchange({
      relationType: 'agent_client',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Orange Money',
      destinationCurrency: 'USD',
      amountSent: 1000,
      commissionRate: 1.5,
      commissionMode: 'deduit_du_montant',
    });

    expect(deducted.commissionAmount).toBe(15);
    expect(deducted.amountToPay).toBe(1000);
    expect(deducted.netAmount).toBe(985);
    expect(deducted.amountToReceive).toBe(985);

    const added = calculateVirtualExchange({
      relationType: 'agent_agent',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Vodacom M-Pesa',
      destinationCurrency: 'USD',
      amountSent: 1000,
      commissionRate: 1.5,
      commissionMode: 'ajoute_a_payer',
    });

    expect(added.commissionAmount).toBe(15);
    expect(added.amountToPay).toBe(1015);
    expect(added.netAmount).toBe(1000);
    expect(added.amountToReceive).toBe(1000);
  });

  it('Test C — Conversion 1 000 USD -> CDF au taux d’achat 2 350 : brut 2 350 000 CDF ; commission en USD et en CDF séparées', () => {
    // 0 % brut
    const gross = calculateVirtualExchange({
      relationType: 'agent_client',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Airtel Money',
      destinationCurrency: 'CDF',
      amountSent: 1000,
      commissionRate: 0,
      commissionMode: 'deduit_du_montant',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(gross.exchangeRate).toBe(2350);
    expect(gross.grossConvertedAmount).toBe(2350000);
    expect(gross.amountToReceive).toBe(2350000);

    // Commission 1,5 % déduite en USD
    const commUsd = calculateVirtualExchange({
      relationType: 'agent_client',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Airtel Money',
      destinationCurrency: 'CDF',
      amountSent: 1000,
      commissionRate: 1.5,
      commissionMode: 'deduit_du_montant',
      commissionCurrency: 'USD',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(commUsd.commissionCurrency).toBe('USD');
    expect(commUsd.commissionAmount).toBe(15);
    expect(commUsd.netAmount).toBe(985);
    expect(commUsd.amountToReceive).toBe(985 * 2350);

    // Commission 1,5 % déduite en CDF
    const commCdf = calculateVirtualExchange({
      relationType: 'agent_client',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Airtel Money',
      destinationCurrency: 'CDF',
      amountSent: 1000,
      commissionRate: 1.5,
      commissionMode: 'deduit_du_montant',
      commissionCurrency: 'CDF',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(commCdf.commissionCurrency).toBe('CDF');
    expect(commCdf.commissionAmount).toBe(35250);
    expect(commCdf.amountToReceive).toBe(2350000 - 35250);
  });

  it('Test D — Achat de dollars : client remet 2 400 000 CDF au taux de vente 2 400 -> 1 000 USD brut (avec & sans commission)', () => {
    const noComm = calculateVirtualBuySell({
      mechanism: 'achat_virtuel',
      relationType: 'agent_client',
      sourceNetwork: 'Cash',
      sourceCurrency: 'CDF',
      destinationNetwork: 'Airtel Money',
      destinationCurrency: 'USD',
      amountSent: 2400000,
      commissionRate: 0,
      commissionMode: 'deduit_du_montant',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(noComm.appliedRateKind).toBe('vente');
    expect(noComm.exchangeRate).toBe(2400);
    expect(noComm.grossConvertedAmount).toBe(1000);
    expect(noComm.amountToReceive).toBe(1000);

    const withComm = calculateVirtualBuySell({
      mechanism: 'achat_virtuel',
      relationType: 'agent_client',
      sourceNetwork: 'Cash',
      sourceCurrency: 'CDF',
      destinationNetwork: 'Airtel Money',
      destinationCurrency: 'USD',
      amountSent: 2400000,
      commissionRate: 2,
      commissionMode: 'deduit_du_montant',
      commissionCurrency: 'USD',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(withComm.commissionAmount).toBe(20);
    expect(withComm.amountToReceive).toBe(980);
  });

  it('Test E — Vente de dollars : client remet 1 000 USD au taux d’achat 2 350 -> 2 350 000 CDF brut (avec & sans commission)', () => {
    const noComm = calculateVirtualBuySell({
      mechanism: 'vente_virtuelle',
      relationType: 'agent_client',
      sourceNetwork: 'Vodacom M-Pesa',
      sourceCurrency: 'USD',
      destinationNetwork: 'Cash',
      destinationCurrency: 'CDF',
      amountSent: 1000,
      commissionRate: 0,
      commissionMode: 'deduit_du_montant',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(noComm.appliedRateKind).toBe('achat');
    expect(noComm.exchangeRate).toBe(2350);
    expect(noComm.grossConvertedAmount).toBe(2350000);
    expect(noComm.amountToReceive).toBe(2350000);

    const withComm = calculateVirtualBuySell({
      mechanism: 'vente_virtuelle',
      relationType: 'agent_client',
      sourceNetwork: 'Vodacom M-Pesa',
      sourceCurrency: 'USD',
      destinationNetwork: 'Cash',
      destinationCurrency: 'CDF',
      amountSent: 1000,
      commissionRate: 1.3,
      commissionMode: 'deduit_du_montant',
      commissionCurrency: 'USD',
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(withComm.commissionAmount).toBe(13);
    expect(withComm.amountToReceive).toBe(987 * 2350);
  });

  it('Test F — Marge commerciale : 10 000 USD achetés à 2 350 et vendus à 2 400 -> bénéfice 500 000 CDF (et alerte perte si vente < achat)', () => {
    const margin = calculateCommercialMargin({
      usdAmount: 10000,
      purchaseRate: 2350,
      sellingRate: 2400,
    });
    expect(margin.unitMarginCdfPerUsd).toBe(50);
    expect(margin.totalPurchaseCdf).toBe(23500000);
    expect(margin.totalSellingCdf).toBe(24000000);
    expect(margin.totalProfitCdf).toBe(500000);
    expect(margin.outcome).toBe('benefice');

    const loss = calculateCommercialMargin({
      usdAmount: 1000,
      purchaseRate: 2400,
      sellingRate: 2350,
    });
    expect(loss.unitMarginCdfPerUsd).toBe(-50);
    expect(loss.totalProfitCdf).toBe(-50000);
    expect(loss.outcome).toBe('perte');
  });

  it('Test G — La mise à jour des taux DG ne modifie jamais les opérations historiques', async () => {
    const rate = await publishExchangeRate(
      {
        scope: 'global',
        purchaseRate: 2350,
        sellingRate: 2400,
        publishInAnnonces: true,
      },
      DG,
    );

    const created = await createServiceOperation(
      {
        serviceCategory: 'vente_virtuelle',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma Centre',
        requestedByName: 'Client Historique',
        operatorName: 'Airtel Money',
        targetOperatorName: 'Cash',
        amountSent: 500,
        sentCurrency: 'USD',
        amountReceived: 500 * 2350,
        receivedCurrency: 'CDF',
        exchangeRate: 2350,
        purchaseRate: 2350,
        sellingRate: 2400,
        rateSnapshot: buildRateSnapshot(rate, 2350, 'achat'),
      },
      AGENT_GOMA,
    );

    // La DG change les taux ultérieurement
    const updatedRate = await updateExchangeRate(
      rate.id,
      {
        purchaseRate: 2600,
        sellingRate: 2680,
        reason: 'Variation marché',
      },
      DG,
    );
    expect(updatedRate.version).toBe(2);
    expect(updatedRate.history).toHaveLength(2);

    const reloaded = await db.operations.get(created.operation.id);
    expect(reloaded?.exchangeRate).toBe(2350);
    expect(reloaded?.rateSnapshot?.purchaseRate).toBe(2350);
    expect(reloaded?.rateSnapshot?.sellingRate).toBe(2400);
    expect(reloaded?.amountReceived).toBe(500 * 2350);
  });

  it('Test H — Priorité agence > global, isolation inter-agences et blocage des taux expirés', async () => {
    const now = Date.now();
    await publishExchangeRate(
      {
        scope: 'global',
        purchaseRate: 2350,
        sellingRate: 2400,
        effectiveFrom: now - 10_000,
        publishInAnnonces: false,
      },
      DG,
    );
    await publishExchangeRate(
      {
        scope: 'agence',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma Centre',
        purchaseRate: 2380,
        sellingRate: 2430,
        effectiveFrom: now - 5_000,
        publishInAnnonces: false,
      },
      DG,
    );

    // Goma reçoit son taux spécifique, Bukavu reçoit le taux global
    const gomaRate = await resolveApplicableExchangeRate('agence-goma', now);
    const bukavuRate = await resolveApplicableExchangeRate('agence-bukavu', now);
    expect(gomaRate?.purchaseRate).toBe(2380);
    expect(bukavuRate?.purchaseRate).toBe(2350);

    // Taux expiré jamais réutilisé silencieusement
    await db.exchangeRates.clear();
    await publishExchangeRate(
      {
        scope: 'global',
        purchaseRate: 2200,
        sellingRate: 2250,
        effectiveFrom: now - 100_000,
        effectiveUntil: now - 1_000,
        publishInAnnonces: false,
      },
      DG,
    );
    const expiredCheck = await resolveApplicableExchangeRate('agence-goma', now);
    expect(expiredCheck).toBeNull();
  });

  it('Test I — Modifier la commission ou le taux après accord client invalide le consentement et bloque l’exécution', async () => {
    const created = await createServiceOperation(
      {
        serviceCategory: 'change_virtuel',
        relationType: 'agent_client',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma Centre',
        requestedByUid: CLIENT.uid,
        requestedByName: CLIENT.displayName,
        operatorName: 'Airtel Money',
        targetOperatorName: 'Orange Money',
        amountSent: 1000,
        sentCurrency: 'USD',
        amountReceived: 985,
        receivedCurrency: 'USD',
        commissionRate: 1.5,
        commissionAmount: 15,
        commissionCurrency: 'USD',
        commissionMode: 'deduit_du_montant',
        requireClientConsent: true,
      },
      AGENT_GOMA,
    );

    // Avant acceptation : exécution bloquée
    await expect(
      executeServiceOperation(created.operation.id, { executionSucceeded: true }, AGENT_GOMA),
    ).rejects.toThrow(/consentement/i);

    // Le client accepte
    const accepted = await recordClientConsentDecision(
      created.operation.id,
      { decision: 'accepte' },
      CLIENT,
    );
    expect(accepted.consentStatus).toBe('accepte');
    expect(accepted.exchangeWorkflowStatus).toBe('acceptee_client');

    // Déclaration paiement != confirmation paiement
    const declared = await declareClientPayment(
      created.operation.id,
      { reference: 'OM-DECL-001' },
      CLIENT,
    );
    expect(declared.paymentStatus).toBe('declare');
    expect(declared.deliveryStatus).toBe('en_attente');

    // Agent modifie la commission de 1,5 % à 2 % -> consentement INVALIDÉ !
    const revised = await reviseExchangeConditions(
      created.operation.id,
      { commissionRate: 2, reason: 'Ajustement réseau' },
      AGENT_GOMA,
    );
    expect(revised.consentInvalidated).toBe(true);
    expect(revised.operation.consentStatus).toBe('invalide');
    expect(revised.operation.exchangeWorkflowStatus).toBe('en_attente_consentement');

    // Exécution à nouveau bloquée tant que le client n'a pas ré-accepté
    await expect(
      executeServiceOperation(created.operation.id, { executionSucceeded: true }, AGENT_GOMA),
    ).rejects.toThrow(/modifiées après accord/i);

    // Confirmation de paiement distincte de la remise
    const confirmedPay = await confirmPaymentReceived(
      created.operation.id,
      { reference: 'OM-OK-001' },
      AGENT_GOMA,
    );
    expect(confirmedPay.paymentStatus).toBe('confirme');
    expect(confirmedPay.deliveryStatus).toBe('en_attente');
  });

  it('Test J — Un agent non autorisé ne peut modifier ni les taux globaux, ni les plafonds, ni dépasser les limites DG', async () => {
    await expect(
      publishExchangeRate(
        {
          scope: 'global',
          purchaseRate: 2500,
          sellingRate: 2550,
        },
        AGENT_GOMA,
      ),
    ).rejects.toThrow(/Accès refusé/i);

    await expect(
      saveExchangePolicy(
        {
          scope: 'global',
          operationType: 'change_virtuel',
          relationType: 'tous',
          sourceNetwork: 'tous',
          destinationNetwork: 'tous',
          currency: 'tous',
          allowedRates: [0, 1.5],
          defaultRate: 1.5,
          maxRate: 5,
          allowZeroCommission: true,
          allowCustomRate: true,
          defaultChargeMode: 'deduit_du_montant',
          minMarginCdf: 0,
          maxMarginCdf: null,
          allowNegativeMargin: false,
        },
        AGENT_GOMA,
      ),
    ).rejects.toThrow(/Accès refusé/i);

    // Vérification de la politique DG sur un taux personnalisé hors plafond
    const policy = await saveExchangePolicy(
      {
        scope: 'global',
        operationType: 'change_virtuel',
        relationType: 'agent_client',
        sourceNetwork: 'tous',
        destinationNetwork: 'tous',
        currency: 'USD',
        allowedRates: [0, 1.3, 1.5, 2],
        defaultRate: 1.5,
        maxRate: 2,
        allowZeroCommission: true,
        allowCustomRate: false,
        defaultChargeMode: 'deduit_du_montant',
        minMarginCdf: 10,
        maxMarginCdf: 100,
        allowNegativeMargin: false,
      },
      DG,
    );

    const calc = calculateVirtualExchange({
      relationType: 'agent_client',
      sourceNetwork: 'Airtel Money',
      sourceCurrency: 'USD',
      destinationNetwork: 'Orange Money',
      destinationCurrency: 'USD',
      amountSent: 500,
      commissionRate: 3.5,
      commissionMode: 'deduit_du_montant',
    });

    const check = validateCalculationAgainstPolicy({
      result: calc,
      policy,
      canUseCustomCommission: false,
      canUseCustomMargin: false,
    });
    expect(check.allowed).toBe(false);
    expect(check.violations.length).toBeGreaterThan(0);

    // Vérification statique dans firestore.rules
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rules).toContain('match /exchangeRates/{rateId}');
    expect(rules).toContain('match /exchangePolicies/{policyId}');
    expect(rules).toContain("hasPermission('op.manage_exchange_rates')");
    expect(rules).toContain("request.resource.data.get('consentStatus', '') == 'invalide'");
  });
});
