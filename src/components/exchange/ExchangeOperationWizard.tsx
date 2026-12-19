import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  calculateExchangeOperation,
  validateCalculationAgainstPolicy,
} from '../../services/ExchangeCalculationService';
import {
  buildRateSnapshot,
  resolveApplicableExchangeRate,
  resolveExchangePolicy,
} from '../../services/ExchangeRateService';
import { hasExchangePermission } from '../../services/OperationPermissionService';
import {
  createServiceOperation,
  recordClientConsentDecision,
} from '../../services/ServiceOperationWorkflowService';
import type { AppUser } from '../../types/auth';
import {
  COMMISSION_CHARGE_MODE_LABELS,
  DEFAULT_BUY_SELL_COMMISSION_RATES,
  DEFAULT_VIRTUAL_EXCHANGE_COMMISSION_RATES,
  EXCHANGE_MECHANISM_LABELS,
  EXCHANGE_RELATION_LABELS,
  MOBILE_MONEY_NETWORKS,
  type CommissionChargeMode,
  type ExchangeCommissionPolicy,
  type ExchangeCurrency,
  type ExchangeMechanismType,
  type ExchangeRateRecord,
  type ExchangeRelationType,
} from '../../types/exchange';
import ExchangeRatesPanel from './ExchangeRatesPanel';

interface ExchangeOperationWizardProps {
  initialMechanism: ExchangeMechanismType;
  user: AppUser | null;
  selectedAgencyId: string;
  selectedAgencyName: string;
  onSuccess: () => Promise<void>;
}

const STEPS = [
  { id: 1, label: 'Type' },
  { id: 2, label: 'Transfert' },
  { id: 3, label: 'Conditions' },
  { id: 4, label: 'Récapitulatif' },
  { id: 5, label: 'Consentement' },
  { id: 6, label: 'Suivi' },
] as const;

export default function ExchangeOperationWizard({
  initialMechanism,
  user,
  selectedAgencyId,
  selectedAgencyName,
  onSuccess,
}: ExchangeOperationWizardProps) {
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const notify = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice((prev) => (prev?.text === text ? null : prev)), 5000);
  }, []);
  const [step, setStep] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);

  // Étape 1 : mécanisme & relation
  const [mechanism, setMechanism] = useState<ExchangeMechanismType>(initialMechanism);
  const [relationType, setRelationType] = useState<ExchangeRelationType>('agent_client');

  // Étape 2 : réseaux, devises (MÊME DEVISE AUTORISÉE sur réseaux différents !), montant, acteurs
  const [sourceNetwork, setSourceNetwork] = useState<string>(
    initialMechanism === 'change_cash' ? 'Cash' : 'Airtel Money',
  );
  const [customSourceNetwork, setCustomSourceNetwork] = useState('');
  const [sourceCurrency, setSourceCurrency] = useState<ExchangeCurrency>('USD');
  const [destinationNetwork, setDestinationNetwork] = useState<string>(
    initialMechanism === 'change_cash' ? 'Cash' : 'Orange Money',
  );
  const [customDestNetwork, setCustomDestNetwork] = useState('');
  const [destinationCurrency, setDestinationCurrency] = useState<ExchangeCurrency>('USD');
  const [amountSent, setAmountSent] = useState('');
  const [requestedByName, setRequestedByName] = useState('');
  const [sourceAccount, setSourceAccount] = useState('');
  const [destAccount, setDestAccount] = useState('');
  const [notes, setNotes] = useState('');

  // Étape 3 : taux officiel DG, politique & commission % ou marge commerciale CDF/USD
  const [activeRate, setActiveRate] = useState<ExchangeRateRecord | null>(null);
  const [policy, setPolicy] = useState<ExchangeCommissionPolicy | null>(null);
  const [rateRefreshTick, setRateRefreshTick] = useState(0);

  const [commissionRate, setCommissionRate] = useState<number>(0);
  const [customCommActive, setCustomCommActive] = useState(false);
  const [customCommInput, setCustomCommInput] = useState('');
  const [commissionMode, setCommissionMode] = useState<CommissionChargeMode>('deduit_du_montant');
  const [commissionCurrency, setCommissionCurrency] = useState<ExchangeCurrency>('USD');
  const [customPurchaseRate, setCustomPurchaseRate] = useState('');
  const [customSellingRate, setCustomSellingRate] = useState('');
  const [applyUsdRateSide, setApplyUsdRateSide] = useState<'auto' | 'achat' | 'vente'>('auto');

  // Étape 5 : consentement client
  const [consentDecision, setConsentDecision] = useState<'en_attente' | 'accepte'>('en_attente');
  const [consentReason, setConsentReason] = useState('');

  // Étape 6 : suivi & traçabilité réelle (jamais d'API externe simulée)
  const [markPaymentConfirmed, setMarkPaymentConfirmed] = useState(false);
  const [externalOperatorRef, setExternalOperatorRef] = useState('');

  const canCustomComm = hasExchangePermission(user, 'op.custom_commission');
  const canCustomMargin = hasExchangePermission(user, 'op.custom_margin');
  const canConfirmPayment = hasExchangePermission(user, 'op.confirm_payment');

  useEffect(() => {
    setMechanism(initialMechanism);
    if (initialMechanism === 'change_cash') {
      setSourceNetwork('Cash');
      setDestinationNetwork('Cash');
      setSourceCurrency('USD');
      setDestinationCurrency('CDF');
    } else if (initialMechanism === 'achat_virtuel') {
      setSourceNetwork('Cash');
      setDestinationNetwork('Airtel Money');
    } else if (initialMechanism === 'vente_virtuelle') {
      setSourceNetwork('Airtel Money');
      setDestinationNetwork('Cash');
    }
  }, [initialMechanism]);

  useEffect(() => {
    let active = true;
    (async () => {
      const [rate, pol] = await Promise.all([
        resolveApplicableExchangeRate(selectedAgencyId || user?.agencyId || null),
        resolveExchangePolicy({
          agencyId: selectedAgencyId || user?.agencyId || null,
          operationType: mechanism,
          relationType,
          sourceNetwork,
          destinationNetwork,
          currency: sourceCurrency,
          amount: Number(amountSent) > 0 ? Number(amountSent) : undefined,
        }),
      ]);
      if (!active) return;
      setActiveRate(rate);
      setPolicy(pol);
      if (pol) {
        setCommissionMode(pol.defaultChargeMode);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    selectedAgencyId,
    user?.agencyId,
    mechanism,
    relationType,
    sourceNetwork,
    destinationNetwork,
    sourceCurrency,
    amountSent,
    rateRefreshTick,
  ]);

  // Aligner par défaut la devise de commission avec la devise source lors d'un changement
  useEffect(() => {
    if (sourceCurrency === destinationCurrency) {
      setCommissionCurrency(sourceCurrency);
    }
  }, [sourceCurrency, destinationCurrency]);

  const effectiveSourceNetwork =
    sourceNetwork === 'Autre' && customSourceNetwork.trim()
      ? customSourceNetwork.trim()
      : sourceNetwork;
  const effectiveDestNetwork =
    destinationNetwork === 'Autre' && customDestNetwork.trim()
      ? customDestNetwork.trim()
      : destinationNetwork;

  const isCrossCurrency = sourceCurrency !== destinationCurrency;
  const presetRates = useMemo(() => {
    if (policy?.allowedRates && policy.allowedRates.length > 0) return policy.allowedRates;
    return mechanism === 'change_virtuel'
      ? DEFAULT_VIRTUAL_EXCHANGE_COMMISSION_RATES
      : DEFAULT_BUY_SELL_COMMISSION_RATES;
  }, [policy, mechanism]);

  const effectiveCommRate = customCommActive
    ? Number(customCommInput.replace(',', '.'))
    : commissionRate;

  const effectivePurchaseRate = useMemo(() => {
    if (canCustomMargin && customPurchaseRate.trim()) return Number(customPurchaseRate);
    return activeRate?.purchaseRate ?? null;
  }, [canCustomMargin, customPurchaseRate, activeRate]);

  const effectiveSellingRate = useMemo(() => {
    if (canCustomMargin && customSellingRate.trim()) return Number(customSellingRate);
    return activeRate?.sellingRate ?? null;
  }, [canCustomMargin, customSellingRate, activeRate]);

  const calcOutcome = useMemo(() => {
    const amt = Number(amountSent);
    if (!Number.isFinite(amt) || amt <= 0) return { result: null, error: null };
    try {
      const result = calculateExchangeOperation({
        mechanism,
        relationType,
        sourceNetwork: effectiveSourceNetwork,
        sourceCurrency,
        destinationNetwork: effectiveDestNetwork,
        destinationCurrency,
        amountSent: amt,
        commissionRate: Number.isFinite(effectiveCommRate) ? Math.max(0, effectiveCommRate) : 0,
        commissionMode,
        commissionCurrency,
        purchaseRate: effectivePurchaseRate,
        sellingRate: effectiveSellingRate,
        applyUsdRateSide,
      });
      return { result, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Calcul invalide.',
      };
    }
  }, [
    amountSent,
    mechanism,
    relationType,
    effectiveSourceNetwork,
    sourceCurrency,
    effectiveDestNetwork,
    destinationCurrency,
    effectiveCommRate,
    commissionMode,
    commissionCurrency,
    effectivePurchaseRate,
    effectiveSellingRate,
    applyUsdRateSide,
  ]);

  const policyCheck = useMemo(() => {
    if (!calcOutcome.result) return null;
    return validateCalculationAgainstPolicy({
      result: calcOutcome.result,
      policy,
      canUseCustomCommission: canCustomComm,
      canUseCustomMargin: canCustomMargin,
      presetRates,
    });
  }, [calcOutcome.result, policy, canCustomComm, canCustomMargin, presetRates]);

  const canAdvance = (targetStep: number): boolean => {
    if (targetStep === 2) return true;
    if (targetStep === 3) {
      if (!requestedByName.trim()) {
        notify('error', 'Veuillez renseigner le nom du client / agent concerné.');
        return false;
      }
      if (!Number(amountSent) || Number(amountSent) <= 0) {
        notify('error', 'Veuillez saisir un montant strictement supérieur à 0.');
        return false;
      }
      if (mechanism === 'change_virtuel' && effectiveSourceNetwork === effectiveDestNetwork && !isCrossCurrency) {
        notify('error', 'Choisissez soit deux réseaux différents, soit deux devises différentes.');
        return false;
      }
      return true;
    }
    if (targetStep >= 4) {
      if (calcOutcome.error || !calcOutcome.result) {
        notify('error', calcOutcome.error || 'Conditions financières incomplètes ou taux actif manquant.');
        return false;
      }
      if (policyCheck && !policyCheck.allowed) {
        notify('error', policyCheck.violations[0]);
        return false;
      }
      return true;
    }
    return true;
  };

  const handleSubmit = async () => {
    if (!user || !calcOutcome.result) return;
    if (policyCheck && !policyCheck.allowed) {
      notify('error', policyCheck.violations[0]);
      return;
    }
    setSubmitting(true);
    try {
      const r = calcOutcome.result;
      const rateSnapshot = buildRateSnapshot(activeRate, r.exchangeRate, r.appliedRateKind);
      const outcome = await createServiceOperation(
        {
          serviceCategory: mechanism,
          relationType,
          agencyId: selectedAgencyId || user.agencyId || 'agence-goma',
          agencyName: selectedAgencyName || 'Agence',
          requestedByName: requestedByName.trim(),
          amountSent: r.amountSent,
          sentCurrency: r.sourceCurrency,
          amountReceived: r.amountToReceive,
          receivedCurrency: r.destinationCurrency,
          exchangeRate: r.exchangeRate,
          exchangeRateAppliedKind: r.appliedRateKind,
          commissionRate: r.commissionRate,
          commissionAmount: r.commissionAmount,
          commissionCurrency: r.commissionCurrency,
          commissionMode: r.commissionMode,
          feeMode:
            r.commissionMode === 'deduit_du_montant' ? 'deduit_du_montant' : 'ajoute_a_payer',
          netAmount: r.netAmount,
          amountToPay: r.amountToPay,
          amountToReceive: r.amountToReceive,
          purchaseRate: r.purchaseRate,
          sellingRate: r.sellingRate,
          unitMargin: r.unitMarginCdfPerUsd,
          totalProfit: r.totalProfitCdf,
          marginOutcome: r.marginOutcome,
          rateSnapshot,
          conditionsFingerprint: r.conditionsFingerprint,
          requireClientConsent: consentDecision !== 'accepte',
          consentStatus: consentDecision,
          operatorName: r.sourceNetwork,
          accountNumber: sourceAccount.trim() || undefined,
          targetOperatorName: r.destinationNetwork,
          targetAccountNumber: destAccount.trim() || null,
          externalOperatorRef: externalOperatorRef.trim() || null,
          markCashReceived: markPaymentConfirmed && canConfirmPayment,
          comments: notes.trim() || undefined,
          description: `${EXCHANGE_MECHANISM_LABELS[mechanism].shortLabel} : ${r.amountSent.toLocaleString('fr-FR')} ${r.sourceCurrency} (${r.sourceNetwork}) → ${r.amountToReceive.toLocaleString('fr-FR')} ${r.destinationCurrency} (${r.destinationNetwork})`,
        },
        user,
      );

      if (consentDecision === 'accepte') {
        await recordClientConsentDecision(
          outcome.operation.id,
          { decision: 'accepte', reason: consentReason || 'Acceptation confirmée au guichet' },
          user,
        );
      }

      notify(
        'success',
        `Opération ${outcome.operation.operationNumber} enregistrée (${consentDecision === 'accepte' ? 'consentement accepté' : 'en attente de consentement client'}).`,
      );
      setStep(1);
      setAmountSent('');
      setRequestedByName('');
      setSourceAccount('');
      setDestAccount('');
      setExternalOperatorRef('');
      setNotes('');
      setConsentDecision('en_attente');
      setMarkPaymentConfirmed(false);
      await onSuccess();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : "Impossible d'enregistrer l'opération.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Bandeau taux DG actif */}
      <ExchangeRatesPanel
        user={user}
        compact
        onRateChanged={() => setRateRefreshTick((t) => t + 1)}
      />

      {notice && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Frise 6 étapes responsive */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
          {STEPS.map((s) => {
            const done = step > s.id;
            const current = step === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step || canAdvance(s.id)) setStep(s.id);
                }}
                className={`min-h-[42px] rounded-lg px-2 py-1.5 text-[11px] font-bold flex items-center justify-center gap-1 border transition ${
                  current
                    ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C] dark:border-[#C58B39]'
                    : done
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                      : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800/60 dark:text-slate-400 dark:border-slate-700'
                }`}
              >
                {done ? <Check className="h-3 w-3 shrink-0" /> : <span>{s.id}.</span>}
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Corps du wizard */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        {/* ÉTAPE 1 — Type d'opération */}
        {step === 1 && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Étape 1 — Choisir le mécanisme métier
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                La commission (%) et la marge commerciale (CDF/USD) sont des mécanismes strictement distincts.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(['change_virtuel', 'achat_virtuel', 'vente_virtuelle', 'change_cash'] as ExchangeMechanismType[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMechanism(m)}
                  className={`text-left rounded-xl border p-3.5 transition ${
                    mechanism === m
                      ? 'border-[#0B192C] bg-[#0B192C]/[0.04] dark:border-[#C58B39] dark:bg-[#C58B39]/10'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-black text-slate-900 dark:text-white">
                    {EXCHANGE_MECHANISM_LABELS[m].label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {EXCHANGE_MECHANISM_LABELS[m].description}
                  </p>
                </button>
              ))}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Relation entre les intervenants
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['agent_client', 'agent_agent'] as ExchangeRelationType[]).map((rel) => (
                  <button
                    key={rel}
                    type="button"
                    onClick={() => setRelationType(rel)}
                    className={`min-h-[44px] rounded-lg border text-xs font-bold transition ${
                      relationType === rel
                        ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C]'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {EXCHANGE_RELATION_LABELS[rel]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ÉTAPE 2 — Informations de transfert */}
        {step === 2 && (
          <div className="space-y-4">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Étape 2 — Informations de transfert &amp; réseaux
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Réseau / Canal d'envoi *
                </label>
                <select
                  value={sourceNetwork}
                  onChange={(e) => setSourceNetwork(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                >
                  {MOBILE_MONEY_NETWORKS.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                {sourceNetwork === 'Autre' && (
                  <input
                    type="text"
                    value={customSourceNetwork}
                    onChange={(e) => setCustomSourceNetwork(e.target.value)}
                    placeholder="Préciser le réseau source..."
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                  />
                )}
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Devise d'envoi *
                </label>
                <select
                  value={sourceCurrency}
                  onChange={(e) => setSourceCurrency(e.target.value as ExchangeCurrency)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-bold"
                >
                  <option value="USD">USD ($)</option>
                  <option value="CDF">CDF (FC)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Réseau / Canal de réception *
                </label>
                <select
                  value={destinationNetwork}
                  onChange={(e) => setDestinationNetwork(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                >
                  {MOBILE_MONEY_NETWORKS.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                {destinationNetwork === 'Autre' && (
                  <input
                    type="text"
                    value={customDestNetwork}
                    onChange={(e) => setCustomDestNetwork(e.target.value)}
                    placeholder="Préciser le réseau destination..."
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                  />
                )}
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Devise de réception *
                </label>
                <select
                  value={destinationCurrency}
                  onChange={(e) => setDestinationCurrency(e.target.value as ExchangeCurrency)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-bold"
                >
                  <option value="USD">USD ($)</option>
                  <option value="CDF">CDF (FC)</option>
                </select>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Même devise autorisée si les réseaux diffèrent (ex. Airtel USD → Orange USD).
                </p>
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Montant envoyé ({sourceCurrency}) *
                </label>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  required
                  value={amountSent}
                  onChange={(e) => setAmountSent(e.target.value)}
                  placeholder="Ex: 1000"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nom du {relationType === 'agent_agent' ? 'partenaire / agent' : 'client / abonné'} *
                </label>
                <input
                  type="text"
                  required
                  value={requestedByName}
                  onChange={(e) => setRequestedByName(e.target.value)}
                  placeholder="Nom complet"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Compte / Téléphone d'envoi
                </label>
                <input
                  type="text"
                  value={sourceAccount}
                  onChange={(e) => setSourceAccount(e.target.value)}
                  placeholder="099... / 081..."
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Compte / Téléphone de réception
                </label>
                <input
                  type="text"
                  value={destAccount}
                  onChange={(e) => setDestAccount(e.target.value)}
                  placeholder="089... / 082..."
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-mono"
                />
              </div>
            </div>
          </div>
        )}

        {/* ÉTAPE 3 — Conditions financières */}
        {step === 3 && (
          <div className="space-y-4">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Étape 3 — Commission (%) &amp; Taux / Marge commerciale
            </h3>

            {/* Bloc Commission en % */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                1. Commission de service (%) — optionnelle
              </p>
              <div className="flex flex-wrap gap-2">
                {presetRates.map((rate) => {
                  const selected = !customCommActive && commissionRate === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => {
                        setCustomCommActive(false);
                        setCommissionRate(rate);
                      }}
                      className={`min-h-[40px] rounded-lg border px-3 text-xs font-mono font-bold transition ${
                        selected
                          ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C]'
                          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {rate === 0 ? '0 % (Aucune)' : `${rate} %`}
                    </button>
                  );
                })}
                {canCustomComm && (
                  <button
                    type="button"
                    onClick={() => setCustomCommActive(true)}
                    className={`min-h-[40px] rounded-lg border px-3 text-xs font-bold ${
                      customCommActive
                        ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C]'
                        : 'border-dashed border-slate-400 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    Autre (+)
                  </button>
                )}
              </div>

              {customCommActive && canCustomComm && (
                <input
                  type="number"
                  min={0}
                  max={99.9}
                  step="0.05"
                  value={customCommInput}
                  onChange={(e) => setCustomCommInput(e.target.value)}
                  placeholder="Taux personnalisé en % (dans les limites DG)"
                  className="min-h-[42px] w-full sm:w-64 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-mono text-xs"
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Mode de prélèvement (exclusif)
                  </label>
                  <select
                    value={commissionMode}
                    onChange={(e) => setCommissionMode(e.target.value as CommissionChargeMode)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                  >
                    <option value="deduit_du_montant">{COMMISSION_CHARGE_MODE_LABELS.deduit_du_montant}</option>
                    <option value="ajoute_a_payer">{COMMISSION_CHARGE_MODE_LABELS.ajoute_a_payer}</option>
                  </select>
                </div>
                {isCrossCurrency && (
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Devise de calcul de la commission
                    </label>
                    <select
                      value={commissionCurrency}
                      onChange={(e) => setCommissionCurrency(e.target.value as ExchangeCurrency)}
                      className="min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-bold"
                    >
                      <option value={sourceCurrency}>{sourceCurrency} (devise envoyée)</option>
                      <option value={destinationCurrency}>{destinationCurrency} (devise reçue)</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Bloc Taux & Marge commerciale (si conversion ou change cash) */}
            {(isCrossCurrency || mechanism === 'change_cash') && (
              <div className="rounded-xl border border-[#0B192C]/20 dark:border-[#C58B39]/30 bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-3 text-xs">
                <p className="font-bold text-slate-800 dark:text-slate-100">
                  2. Taux de change &amp; Marge commerciale directe (CDF / USD)
                </p>
                {!activeRate && !canCustomMargin && (
                  <p className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Aucun taux actif DG trouvé : validation bloquée tant qu’un taux valide n’est pas publié.
                  </p>
                )}
                {isCrossCurrency && (
                  <div className="flex flex-wrap gap-2">
                    {(['auto', 'achat', 'vente'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => setApplyUsdRateSide(side)}
                        className={`min-h-[38px] rounded-lg border px-2.5 text-[11px] font-bold ${
                          applyUsdRateSide === side
                            ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C]'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {side === 'auto'
                          ? 'Automatique selon sens'
                          : side === 'achat'
                            ? `Taux d'achat (${activeRate?.purchaseRate ?? '—'})`
                            : `Taux de vente (${activeRate?.sellingRate ?? '—'})`}
                      </button>
                    ))}
                  </div>
                )}
                {canCustomMargin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="number"
                      step="any"
                      value={customPurchaseRate}
                      onChange={(e) => setCustomPurchaseRate(e.target.value)}
                      placeholder={`Taux d'achat override (défaut: ${activeRate?.purchaseRate ?? '—'})`}
                      className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 font-mono"
                    />
                    <input
                      type="number"
                      step="any"
                      value={customSellingRate}
                      onChange={(e) => setCustomSellingRate(e.target.value)}
                      placeholder={`Taux de vente override (défaut: ${activeRate?.sellingRate ?? '—'})`}
                      className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 font-mono"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Alertes / erreurs de calcul ou de politique */}
            {calcOutcome.error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 p-3 text-xs font-bold text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                {calcOutcome.error}
              </div>
            )}
            {policyCheck?.violations.map((v, i) => (
              <div key={i} className="rounded-lg border border-rose-200 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 p-2.5 text-xs font-bold text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                {v}
              </div>
            ))}
            {policyCheck?.warnings.map((w, i) => (
              <div key={i} className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 p-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {w}
              </div>
            ))}
          </div>
        )}

        {/* ÉTAPE 4 — Récapitulatif obligatoire */}
        {step === 4 && calcOutcome.result && (
          <div className="space-y-4">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Étape 4 — Récapitulatif complet avant acceptation
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {[
                ['Mécanisme', EXCHANGE_MECHANISM_LABELS[calcOutcome.result.mechanism].label],
                ['Relation', EXCHANGE_RELATION_LABELS[calcOutcome.result.relationType]],
                ['Montant envoyé', `${calcOutcome.result.amountSent.toLocaleString('fr-FR')} ${calcOutcome.result.sourceCurrency}`],
                ['Réseau d’envoi', calcOutcome.result.sourceNetwork],
                ['Réseau de réception', calcOutcome.result.destinationNetwork],
                ['Devise reçue', calcOutcome.result.destinationCurrency],
                ['Taux de change appliqué', calcOutcome.result.isCrossCurrency ? `1 USD = ${calcOutcome.result.exchangeRate.toLocaleString('fr-FR')} CDF (${calcOutcome.result.appliedRateKind})` : 'Aucun (même devise)'],
                ['Taux de commission (%)', `${calcOutcome.result.commissionRate} % — ${COMMISSION_CHARGE_MODE_LABELS[calcOutcome.result.commissionMode]}`],
                ['Montant de la commission', `${calcOutcome.result.commissionAmount.toLocaleString('fr-FR')} ${calcOutcome.result.commissionCurrency}`],
                ['Montant net', `${calcOutcome.result.netAmount.toLocaleString('fr-FR')} ${calcOutcome.result.commissionCurrency}`],
                ['Montant réellement payé', `${calcOutcome.result.amountToPay.toLocaleString('fr-FR')} ${calcOutcome.result.sourceCurrency}`],
                ['Montant final à recevoir', `${calcOutcome.result.amountToReceive.toLocaleString('fr-FR')} ${calcOutcome.result.destinationCurrency}`],
                ['Agent concerné', user?.displayName || '—'],
                ['Empreinte des conditions', calcOutcome.result.conditionsFingerprint],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-slate-400">{k}</p>
                  <p className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">{v}</p>
                </div>
              ))}
            </div>

            {calcOutcome.result.unitMarginCdfPerUsd != null && (
              <div className={`rounded-lg border p-3 text-xs ${
                calcOutcome.result.marginOutcome === 'perte'
                  ? 'border-rose-300 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
                  : 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
              }`}>
                <p className="font-black">Marge commerciale (distincte de la commission %)</p>
                <p className="font-mono tabular-nums mt-0.5">
                  Achat : {calcOutcome.result.purchaseRate?.toLocaleString('fr-FR')} · Vente : {calcOutcome.result.sellingRate?.toLocaleString('fr-FR')} · Écart : <strong>{calcOutcome.result.unitMarginCdfPerUsd.toLocaleString('fr-FR')} CDF/USD</strong> · Résultat estimé : <strong>{calcOutcome.result.totalProfitCdf?.toLocaleString('fr-FR')} CDF</strong> ({calcOutcome.result.marginOutcome})
                </p>
              </div>
            )}
          </div>
        )}

        {/* ÉTAPE 5 — Consentement explicite du client */}
        {step === 5 && (
          <div className="space-y-4">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Étape 5 — Consentement explicite du client / partenaire
            </h3>
            <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 flex gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Toute modification ultérieure du taux, de la commission, du mode de prélèvement ou des montants invalidera automatiquement le consentement enregistré et exigera une nouvelle acceptation.
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConsentDecision('en_attente')}
                className={`min-h-[54px] rounded-xl border p-3 text-left text-xs ${
                  consentDecision === 'en_attente'
                    ? 'border-[#0B192C] bg-[#0B192C]/[0.05] dark:border-[#C58B39] dark:bg-[#C58B39]/10'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <p className="font-black text-slate-900 dark:text-white">En attente du client</p>
                <p className="text-[11px] text-slate-500">Exécution bloquée tant que le client n’a pas validé.</p>
              </button>
              <button
                type="button"
                onClick={() => setConsentDecision('accepte')}
                className={`min-h-[54px] rounded-xl border p-3 text-left text-xs ${
                  consentDecision === 'accepte'
                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <p className="font-black text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Client a accepté les conditions
                </p>
                <p className="text-[11px] text-slate-500">Empreinte figée et horodatée avec l’accord client.</p>
              </button>
            </div>
            <input
              type="text"
              value={consentReason}
              onChange={(e) => setConsentReason(e.target.value)}
              placeholder="Note / précision sur l'accord client (optionnel)"
              className="min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs"
            />
          </div>
        )}

        {/* ÉTAPE 6 — Suivi & confirmation */}
        {step === 6 && (
          <div className="space-y-4">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Étape 6 — Enregistrement &amp; suivi opérationnel
            </h3>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-xs text-slate-700 dark:text-slate-300 flex gap-2">
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#0B192C] dark:text-[#C58B39]" />
              <span>
                Ets AMANI assure la gestion interne et la traçabilité des opérations : aucun transfert Airtel Money, Orange Money ou Vodacom M-Pesa n’est déclenché automatiquement par API.
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Référence externe opérateur (si déjà effectuée)
                </label>
                <input
                  type="text"
                  value={externalOperatorRef}
                  onChange={(e) => setExternalOperatorRef(e.target.value)}
                  placeholder="Ex: MP-..., AM-..., OM-..."
                  className="min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Observation interne
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Notes de dossier..."
                  className="min-h-[42px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3"
                />
              </div>
            </div>
            {canConfirmPayment && (
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={markPaymentConfirmed}
                  onChange={(e) => setMarkPaymentConfirmed(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                Paiement client effectivement reçu et vérifié (la remise / le crédit restera une étape distincte)
              </label>
            )}
          </div>
        )}

        {/* Barre navigation wizard */}
        <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-3">
          <button
            type="button"
            disabled={step === 1 || submitting}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Précédent
          </button>

          {step < 6 ? (
            <button
              type="button"
              onClick={() => {
                if (canAdvance(step + 1)) setStep((s) => s + 1);
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-5 text-xs font-bold text-white dark:text-[#0B192C]"
            >
              Suivant
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || Boolean(policyCheck && !policyCheck.allowed)}
              onClick={handleSubmit}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-5 text-xs font-bold text-white disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Enregistrement...' : 'Enregistrer l’opération'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
