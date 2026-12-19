import type {
  CommissionChargeMode,
  ExchangeCalculationInput,
  ExchangeCalculationResult,
  ExchangeCommissionPolicy,
  ExchangeCurrency,
  ExchangeMechanismType,
  ExchangePolicyCheckResult,
  ExchangeRateRecord,
} from '../types/exchange';

/**
 * Arithmétique décimale exacte basée sur BigInt mis à l'échelle.
 * Évite les imprécisions classiques des flottants IEEE 754 (ex: 0.1 + 0.2, 1000 * 1.5 / 100).
 *
 * Règle de précision Ets AMANI :
 * - USD : 2 décimales exactes (centimes, arrondi commercial half-up).
 * - CDF : entier exact (pas de centimes en pratique courante CDF, arrondi half-up).
 * - Taux (%) et taux de change : jusqu'à 6 décimales exactes en interne.
 */
const SCALE_6 = 1_000_000n;

function parseDecimalToScaledBigInt(raw: number | string, decimals = 6): bigint {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new Error('Valeur numérique invalide.');
    }
    // Éviter la notation scientifique pour les très petits/grands nombres
    const normalized = raw.toFixed(decimals);
    return parseDecimalString(normalized, decimals);
  }
  const cleaned = String(raw).trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned || !/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Nombre décimal invalide : "${raw}"`);
  }
  return parseDecimalString(cleaned, decimals);
}

function parseDecimalString(str: string, decimals: number): bigint {
  const negative = str.startsWith('-');
  const unsigned = str.replace(/^[+-]/, '');
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const padded = fracPart.slice(0, decimals).padEnd(decimals, '0');
  const value = BigInt(intPart || '0') * 10n ** BigInt(decimals) + BigInt(padded || '0');
  return negative ? -value : value;
}

/**
 * Division entière avec arrondi commercial half-up (symétrique par rapport à 0).
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new Error('Division par zéro interdite.');
  }
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;
  return negative && rounded !== 0n ? -rounded : rounded;
}

export function roundByCurrency(amount: number, currency: ExchangeCurrency): number {
  const scaled = parseDecimalToScaledBigInt(amount, 6);
  if (currency === 'CDF') {
    const rounded = divRoundHalfUp(scaled, SCALE_6);
    return Number(rounded);
  }
  // USD : 2 décimales exactes
  const cents = divRoundHalfUp(scaled, 10_000n);
  return Number(cents) / 100;
}

export function multiplyExact(a: number, b: number, targetCurrency?: ExchangeCurrency): number {
  const aS = parseDecimalToScaledBigInt(a, 6);
  const bS = parseDecimalToScaledBigInt(b, 6);
  const prod = aS * bS; // échelle 1e12
  if (targetCurrency === 'CDF') {
    return Number(divRoundHalfUp(prod, SCALE_6 * SCALE_6));
  }
  if (targetCurrency === 'USD') {
    const cents = divRoundHalfUp(prod, 10_000n * SCALE_6);
    return Number(cents) / 100;
  }
  const scaled6 = divRoundHalfUp(prod, SCALE_6);
  return Number(scaled6) / 1_000_000;
}

export function divideExact(a: number, b: number, targetCurrency?: ExchangeCurrency): number {
  const aS = parseDecimalToScaledBigInt(a, 6);
  const bS = parseDecimalToScaledBigInt(b, 6);
  if (bS === 0n) {
    throw new Error('Division par zéro interdite.');
  }
  if (targetCurrency === 'CDF') {
    return Number(divRoundHalfUp(aS, bS));
  }
  if (targetCurrency === 'USD') {
    const cents = divRoundHalfUp(aS * 100n, bS);
    return Number(cents) / 100;
  }
  const scaled6 = divRoundHalfUp(aS * SCALE_6, bS);
  return Number(scaled6) / 1_000_000;
}

export function addExact(a: number, b: number, currency: ExchangeCurrency): number {
  const aS = parseDecimalToScaledBigInt(a, 6);
  const bS = parseDecimalToScaledBigInt(b, 6);
  const sum = aS + bS;
  if (currency === 'CDF') return Number(divRoundHalfUp(sum, SCALE_6));
  return Number(divRoundHalfUp(sum, 10_000n)) / 100;
}

export function subtractExact(a: number, b: number, currency: ExchangeCurrency): number {
  const aS = parseDecimalToScaledBigInt(a, 6);
  const bS = parseDecimalToScaledBigInt(b, 6);
  const diff = aS - bS;
  if (currency === 'CDF') return Number(divRoundHalfUp(diff, SCALE_6));
  return Number(divRoundHalfUp(diff, 10_000n)) / 100;
}

export function percentOfExact(
  amount: number,
  ratePercent: number,
  currency: ExchangeCurrency,
): number {
  if (ratePercent === 0 || amount === 0) return 0;
  const amountS = parseDecimalToScaledBigInt(amount, 6);
  const rateS = parseDecimalToScaledBigInt(ratePercent, 6);
  const num = amountS * rateS; // / (100 * 1e12)
  if (currency === 'CDF') {
    return Number(divRoundHalfUp(num, 100n * SCALE_6 * SCALE_6));
  }
  // USD en centimes : num / (100 * 1e10)
  return Number(divRoundHalfUp(num, 100n * 10_000n * SCALE_6)) / 100;
}

export function normalizeNetworkName(network: string): string {
  return String(network || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Empreinte déterministe des conditions financières d'une opération.
 * Si un seul paramètre (taux, commission, mode, montant, devise, réseau, marge) change après
 * l'accord client, l'empreinte change et le consentement précédent est immédiatement invalidé.
 */
export function computeConditionsFingerprint(params: {
  mechanism: ExchangeMechanismType;
  relationType: string;
  sourceNetwork: string;
  sourceCurrency: ExchangeCurrency;
  destinationNetwork: string;
  destinationCurrency: ExchangeCurrency;
  amountSent: number;
  exchangeRate: number;
  commissionRate: number;
  commissionMode: CommissionChargeMode;
  commissionCurrency: ExchangeCurrency;
  commissionAmount: number;
  netAmount: number;
  amountToPay: number;
  amountToReceive: number;
  purchaseRate?: number | null;
  sellingRate?: number | null;
  unitMargin?: number | null;
  totalProfit?: number | null;
}): string {
  const canonical = [
    params.mechanism,
    params.relationType,
    normalizeNetworkName(params.sourceNetwork),
    params.sourceCurrency,
    normalizeNetworkName(params.destinationNetwork),
    params.destinationCurrency,
    roundByCurrency(params.amountSent, params.sourceCurrency),
    Number(params.exchangeRate || 1).toFixed(4),
    Number(params.commissionRate || 0).toFixed(4),
    params.commissionMode,
    params.commissionCurrency,
    roundByCurrency(params.commissionAmount, params.commissionCurrency),
    roundByCurrency(
      params.netAmount,
      params.commissionCurrency === params.destinationCurrency
        ? params.destinationCurrency
        : params.sourceCurrency,
    ),
    roundByCurrency(params.amountToPay, params.sourceCurrency),
    roundByCurrency(params.amountToReceive, params.destinationCurrency),
    params.purchaseRate != null ? Number(params.purchaseRate).toFixed(2) : '',
    params.sellingRate != null ? Number(params.sellingRate).toFixed(2) : '',
    params.unitMargin != null ? Number(params.unitMargin).toFixed(2) : '',
    params.totalProfit != null ? Number(params.totalProfit).toFixed(2) : '',
  ].join('|');

  // Hachage FNV-1a 64-bit déterministe côté client (sans dépendance async WebCrypto)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `FX-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Calcule la marge commerciale directe (CDF par USD) — STRICTEMENT distincte de la commission en %.
 * Formule métier :
 * - Bénéfice unitaire = Taux de vente − Taux d'achat
 * - Bénéfice total   = Montant USD × Bénéfice unitaire
 */
export function calculateCommercialMargin(params: {
  usdAmount: number;
  purchaseRate: number;
  sellingRate: number;
}): {
  usdAmount: number;
  purchaseRate: number;
  sellingRate: number;
  unitMarginCdfPerUsd: number;
  totalPurchaseCdf: number;
  totalSellingCdf: number;
  totalProfitCdf: number;
  outcome: 'benefice' | 'nul' | 'perte';
} {
  if (!Number.isFinite(params.usdAmount) || params.usdAmount < 0) {
    throw new Error('Le montant USD de référence doit être supérieur ou égal à 0.');
  }
  if (!Number.isFinite(params.purchaseRate) || params.purchaseRate <= 0) {
    throw new Error("Le taux d'achat USD/CDF doit être strictement positif.");
  }
  if (!Number.isFinite(params.sellingRate) || params.sellingRate <= 0) {
    throw new Error('Le taux de vente USD/CDF doit être strictement positif.');
  }

  const usdAmount = roundByCurrency(params.usdAmount, 'USD');
  const purchaseRate = roundByCurrency(params.purchaseRate, 'CDF');
  const sellingRate = roundByCurrency(params.sellingRate, 'CDF');
  const unitMarginCdfPerUsd = subtractExact(sellingRate, purchaseRate, 'CDF');
  const totalPurchaseCdf = multiplyExact(usdAmount, purchaseRate, 'CDF');
  const totalSellingCdf = multiplyExact(usdAmount, sellingRate, 'CDF');
  const totalProfitCdf = subtractExact(totalSellingCdf, totalPurchaseCdf, 'CDF');

  const outcome: 'benefice' | 'nul' | 'perte' =
    totalProfitCdf > 0 ? 'benefice' : totalProfitCdf < 0 ? 'perte' : 'nul';

  return {
    usdAmount,
    purchaseRate,
    sellingRate,
    unitMarginCdfPerUsd,
    totalPurchaseCdf,
    totalSellingCdf,
    totalProfitCdf,
    outcome,
  };
}

function resolveExchangeRateForDirection(params: {
  sourceCurrency: ExchangeCurrency;
  destinationCurrency: ExchangeCurrency;
  purchaseRate?: number | null;
  sellingRate?: number | null;
  appliedRateOverride?: number | null;
  applyUsdRateSide?: 'achat' | 'vente' | 'auto';
}): {
  exchangeRate: number;
  appliedRateKind: 'achat' | 'vente' | 'aucun' | 'manuel';
  warning?: string;
} {
  if (params.sourceCurrency === params.destinationCurrency) {
    return { exchangeRate: 1, appliedRateKind: 'aucun' };
  }

  if (
    params.appliedRateOverride != null &&
    Number.isFinite(params.appliedRateOverride) &&
    params.appliedRateOverride > 0
  ) {
    return {
      exchangeRate: roundByCurrency(params.appliedRateOverride, 'CDF'),
      appliedRateKind: 'manuel',
    };
  }

  const side =
    params.applyUsdRateSide === 'achat' || params.applyUsdRateSide === 'vente'
      ? params.applyUsdRateSide
      : // Client remet USD -> Ets AMANI ACHÈTE USD -> taux d'achat
        params.sourceCurrency === 'USD'
        ? 'achat'
        : // Client remet CDF pour recevoir USD -> Ets AMANI VEND USD -> taux de vente
          'vente';

  const rateValue = side === 'achat' ? params.purchaseRate : params.sellingRate;
  if (rateValue == null || !Number.isFinite(rateValue) || rateValue <= 0) {
    throw new Error(
      side === 'achat'
        ? "Aucun taux d'achat USD/CDF actif n'est disponible. La Direction Générale doit publier un taux valide."
        : "Aucun taux de vente USD/CDF actif n'est disponible. La Direction Générale doit publier un taux valide.",
    );
  }

  return {
    exchangeRate: roundByCurrency(rateValue, 'CDF'),
    appliedRateKind: side,
  };
}

/**
 * Moteur unifié de calcul financier exact (Change virtuel, Achat/Vente virtuel, Change Cash).
 * Sépare strictement :
 * - Conversion de devise (appliquée EN PREMIER si devises différentes).
 * - Commission en % (jamais mélangée avec une autre devise ni avec une marge CDF/USD).
 * - Marge commerciale directe en CDF par USD.
 */
export function calculateExchangeOperation(
  input: ExchangeCalculationInput,
): ExchangeCalculationResult {
  const warnings: string[] = [];

  if (!Number.isFinite(input.amountSent) || input.amountSent <= 0) {
    throw new Error('Le montant envoyé doit être strictement supérieur à 0.');
  }
  if (!Number.isFinite(input.commissionRate) || input.commissionRate < 0) {
    throw new Error('Le taux de commission (%) ne peut pas être négatif.');
  }
  if (input.commissionRate >= 100 && input.commissionMode === 'deduit_du_montant') {
    throw new Error('La commission déduite doit être strictement inférieure à 100 %.');
  }

  const isCrossCurrency = input.sourceCurrency !== input.destinationCurrency;
  const isSameNetwork =
    normalizeNetworkName(input.sourceNetwork) === normalizeNetworkName(input.destinationNetwork);

  // Vérification métier Change virtuel :
  // Soit réseaux différents (même devise ou non), soit devises différentes (même réseau ou non).
  if (
    input.mechanism === 'change_virtuel' &&
    isSameNetwork &&
    !isCrossCurrency
  ) {
    throw new Error(
      'Pour un change virtuel, veuillez choisir soit deux réseaux différents (ex. Airtel → Orange), soit deux devises différentes (ex. Airtel USD → Airtel CDF).',
    );
  }

  const amountSent = roundByCurrency(input.amountSent, input.sourceCurrency);

  // 1) Taux & conversion (toujours appliquée AVANT la commission pour ne jamais mélanger USD et CDF)
  const { exchangeRate, appliedRateKind } = resolveExchangeRateForDirection({
    sourceCurrency: input.sourceCurrency,
    destinationCurrency: input.destinationCurrency,
    purchaseRate: input.purchaseRate,
    sellingRate: input.sellingRate,
    appliedRateOverride: input.appliedRateOverride,
    applyUsdRateSide: input.applyUsdRateSide,
  });

  let grossConvertedAmount: number;
  if (!isCrossCurrency) {
    grossConvertedAmount = roundByCurrency(amountSent, input.destinationCurrency);
  } else if (input.sourceCurrency === 'USD' && input.destinationCurrency === 'CDF') {
    grossConvertedAmount = multiplyExact(amountSent, exchangeRate, 'CDF');
  } else {
    grossConvertedAmount = divideExact(amountSent, exchangeRate, 'USD');
  }

  // 2) Commission en % — deux modes mutuellement exclusifs, dans une seule devise explicite
  const commissionCurrency: ExchangeCurrency =
    input.commissionCurrency === 'USD' || input.commissionCurrency === 'CDF'
      ? input.commissionCurrency
      : !isCrossCurrency
        ? input.sourceCurrency
        : input.mechanism === 'change_virtuel'
          ? input.sourceCurrency
          : input.destinationCurrency;

  let commissionAmount = 0;
  let netAmount = 0;
  let amountToPay = amountSent;
  let amountToReceive = grossConvertedAmount;
  let commissionInSourceCurrency: number | null = null;
  let commissionInDestinationCurrency: number | null = null;

  const commRate = Number(input.commissionRate || 0);

  if (commissionCurrency === input.sourceCurrency) {
    commissionAmount = percentOfExact(amountSent, commRate, input.sourceCurrency);
    commissionInSourceCurrency = commissionAmount;

    if (input.commissionMode === 'deduit_du_montant') {
      const netSource = subtractExact(amountSent, commissionAmount, input.sourceCurrency);
      netAmount = netSource;
      amountToPay = amountSent;
      if (!isCrossCurrency) {
        amountToReceive = roundByCurrency(netSource, input.destinationCurrency);
      } else if (input.sourceCurrency === 'USD' && input.destinationCurrency === 'CDF') {
        amountToReceive = multiplyExact(netSource, exchangeRate, 'CDF');
      } else {
        amountToReceive = divideExact(netSource, exchangeRate, 'USD');
      }
    } else {
      // ajoute_a_payer
      netAmount = amountSent;
      amountToPay = addExact(amountSent, commissionAmount, input.sourceCurrency);
      amountToReceive = grossConvertedAmount;
    }
  } else {
    // commissionCurrency === destinationCurrency (cas conversion USD <-> CDF avec commission en devise reçue)
    commissionAmount = percentOfExact(grossConvertedAmount, commRate, input.destinationCurrency);
    commissionInDestinationCurrency = commissionAmount;

    if (input.commissionMode === 'deduit_du_montant') {
      netAmount = subtractExact(grossConvertedAmount, commissionAmount, input.destinationCurrency);
      amountToPay = amountSent;
      amountToReceive = netAmount;
    } else {
      // ajoute_a_payer : l'équivalent de la commission en devise source est ajouté au paiement
      const equivalentSource =
        input.sourceCurrency === 'USD' && input.destinationCurrency === 'CDF'
          ? divideExact(commissionAmount, exchangeRate, 'USD')
          : multiplyExact(commissionAmount, exchangeRate, 'CDF');
      netAmount = grossConvertedAmount;
      amountToPay = addExact(amountSent, equivalentSource, input.sourceCurrency);
      amountToReceive = grossConvertedAmount;
      warnings.push(
        `Commission exprimée en ${commissionCurrency} ajoutée au montant à payer (équivalent ≈ ${equivalentSource.toLocaleString('fr-FR')} ${input.sourceCurrency}).`,
      );
    }
  }

  // 3) Marge commerciale directe en CDF par USD (distincte de la commission %)
  let purchaseRateOut: number | null =
    input.purchaseRate != null && input.purchaseRate > 0
      ? roundByCurrency(input.purchaseRate, 'CDF')
      : null;
  let sellingRateOut: number | null =
    input.sellingRate != null && input.sellingRate > 0
      ? roundByCurrency(input.sellingRate, 'CDF')
      : null;
  let unitMarginCdfPerUsd: number | null = null;
  let totalPurchaseCdf: number | null = null;
  let totalSellingCdf: number | null = null;
  let totalProfitCdf: number | null = null;
  let marginOutcome: 'benefice' | 'nul' | 'perte' | null = null;

  const refUsd =
    input.marginReferenceUsdAmount != null && input.marginReferenceUsdAmount > 0
      ? input.marginReferenceUsdAmount
      : isCrossCurrency
        ? input.sourceCurrency === 'USD'
          ? amountSent
          : grossConvertedAmount
        : null;

  if (
    purchaseRateOut != null &&
    sellingRateOut != null &&
    refUsd != null &&
    refUsd > 0 &&
    (input.mechanism === 'change_cash' || isCrossCurrency)
  ) {
    const margin = calculateCommercialMargin({
      usdAmount: refUsd,
      purchaseRate: purchaseRateOut,
      sellingRate: sellingRateOut,
    });
    unitMarginCdfPerUsd = margin.unitMarginCdfPerUsd;
    totalPurchaseCdf = margin.totalPurchaseCdf;
    totalSellingCdf = margin.totalSellingCdf;
    totalProfitCdf = margin.totalProfitCdf;
    marginOutcome = margin.outcome;
    if (margin.outcome === 'perte') {
      warnings.push(
        `Attention : marge commerciale négative (${margin.unitMarginCdfPerUsd.toLocaleString('fr-FR')} CDF/USD, perte estimée ${Math.abs(margin.totalProfitCdf).toLocaleString('fr-FR')} CDF).`,
      );
    }
  }

  if (amountToReceive < 0) {
    throw new Error('Le montant final à recevoir ne peut pas être négatif.');
  }

  const conditionsFingerprint = computeConditionsFingerprint({
    mechanism: input.mechanism,
    relationType: input.relationType,
    sourceNetwork: input.sourceNetwork,
    sourceCurrency: input.sourceCurrency,
    destinationNetwork: input.destinationNetwork,
    destinationCurrency: input.destinationCurrency,
    amountSent,
    exchangeRate,
    commissionRate: commRate,
    commissionMode: input.commissionMode,
    commissionCurrency,
    commissionAmount,
    netAmount,
    amountToPay,
    amountToReceive,
    purchaseRate: purchaseRateOut,
    sellingRate: sellingRateOut,
    unitMargin: unitMarginCdfPerUsd,
    totalProfit: totalProfitCdf,
  });

  return {
    mechanism: input.mechanism,
    relationType: input.relationType,
    sourceNetwork: input.sourceNetwork,
    sourceCurrency: input.sourceCurrency,
    destinationNetwork: input.destinationNetwork,
    destinationCurrency: input.destinationCurrency,
    isCrossCurrency,
    isSameNetwork,
    amountSent,
    exchangeRate,
    appliedRateKind,
    grossConvertedAmount,
    commissionRate: commRate,
    commissionMode: input.commissionMode,
    commissionCurrency,
    commissionAmount,
    netAmount,
    amountToPay,
    amountToReceive,
    commissionInSourceCurrency,
    commissionInDestinationCurrency,
    purchaseRate: purchaseRateOut,
    sellingRate: sellingRateOut,
    unitMarginCdfPerUsd,
    totalPurchaseCdf,
    totalSellingCdf,
    totalProfitCdf,
    marginOutcome,
    conditionsFingerprint,
    warnings,
  };
}

/**
 * Helpers spécialisés (lisibles et réutilisables par les tests et services).
 */
export function calculateVirtualExchange(
  input: Omit<ExchangeCalculationInput, 'mechanism'>,
): ExchangeCalculationResult {
  return calculateExchangeOperation({ ...input, mechanism: 'change_virtuel' });
}

export function calculateVirtualBuySell(
  input: Omit<ExchangeCalculationInput, 'mechanism'> & {
    mechanism: 'achat_virtuel' | 'vente_virtuelle';
  },
): ExchangeCalculationResult {
  return calculateExchangeOperation(input);
}

/**
 * Vérifie la conformité d'un calcul face à la politique DG applicable et aux permissions utilisateur.
 */
export function validateCalculationAgainstPolicy(params: {
  result: ExchangeCalculationResult;
  policy: ExchangeCommissionPolicy | null;
  canUseCustomCommission: boolean;
  canUseCustomMargin: boolean;
  presetRates?: readonly number[];
}): ExchangePolicyCheckResult {
  const violations: string[] = [];
  const warnings: string[] = [...params.result.warnings];
  const { result, policy } = params;

  const allowedPresets =
    policy?.allowedRates && policy.allowedRates.length > 0
      ? policy.allowedRates
      : params.presetRates
        ? [...params.presetRates]
        : [0, 1.3, 1.5, 2, 2.5, 3, 4];

  const isPreset = allowedPresets.some((r) => Math.abs(r - result.commissionRate) < 0.0001);

  if (result.commissionRate === 0 && policy && !policy.allowZeroCommission) {
    violations.push(
      "La commission 0 % n'est pas autorisée par la politique active de la Direction Générale.",
    );
  }

  if (!isPreset) {
    if (!params.canUseCustomCommission) {
      violations.push(
        `Le taux personnalisé (${result.commissionRate} %) requiert la permission "Saisir une commission personnalisée".`,
      );
    } else if (policy && !policy.allowCustomRate) {
      violations.push(
        'La saisie d’une commission personnalisée est désactivée par la politique DG pour cette opération.',
      );
    }
  }

  if (policy && result.commissionRate > policy.maxRate) {
    violations.push(
      `La commission (${result.commissionRate} %) dépasse le plafond autorisé par la Direction Générale (${policy.maxRate} %).`,
    );
  }

  if (result.unitMarginCdfPerUsd != null && policy) {
    if (result.unitMarginCdfPerUsd < 0 && !policy.allowNegativeMargin) {
      violations.push(
        'Marge commerciale négative (perte) interdite par la Direction Générale.',
      );
    } else if (
      result.unitMarginCdfPerUsd >= 0 &&
      result.unitMarginCdfPerUsd < policy.minMarginCdf &&
      !params.canUseCustomMargin
    ) {
      violations.push(
        `La marge (${result.unitMarginCdfPerUsd} CDF/USD) est inférieure au minimum DG (${policy.minMarginCdf} CDF/USD).`,
      );
    }
    if (
      policy.maxMarginCdf != null &&
      result.unitMarginCdfPerUsd > policy.maxMarginCdf &&
      !params.canUseCustomMargin
    ) {
      violations.push(
        `La marge (${result.unitMarginCdfPerUsd} CDF/USD) dépasse le maximum DG (${policy.maxMarginCdf} CDF/USD).`,
      );
    }
  }

  if (
    result.marginOutcome === 'perte' &&
    !policy &&
    !params.canUseCustomMargin
  ) {
    violations.push(
      'Une opération générant une perte commerciale (taux de vente < taux d’achat) exige une autorisation de la Direction Générale.',
    );
  }

  return {
    allowed: violations.length === 0,
    violations,
    warnings,
  };
}

export function isExchangeRateCurrentlyValid(
  rate: ExchangeRateRecord,
  nowMs = Date.now(),
): boolean {
  if (!rate.isActive) return false;
  if (rate.effectiveFrom > nowMs) return false;
  if (rate.effectiveUntil != null && rate.effectiveUntil < nowMs) return false;
  if (rate.purchaseRate <= 0 || rate.sellingRate <= 0) return false;
  return true;
}

export function getExchangeRateStatus(
  rate: ExchangeRateRecord,
  nowMs = Date.now(),
): 'actif' | 'inactif' | 'planifie' | 'expire' {
  if (!rate.isActive) return 'inactif';
  if (rate.effectiveFrom > nowMs) return 'planifie';
  if (rate.effectiveUntil != null && rate.effectiveUntil < nowMs) return 'expire';
  return 'actif';
}
