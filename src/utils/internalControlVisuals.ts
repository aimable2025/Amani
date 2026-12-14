import type { LocalCashSession } from '../lib/db';
import { getFinancialThresholds } from '../services/FinancialLedgerService';
import type { AppUser } from '../types/auth';
import type { ReconciliationToleranceConfig } from '../types/financialSupervision';
import type { Bordereau, Operation } from '../types/operation';

export type ControlSeverityLevel = 'institutional' | 'emerald' | 'amber' | 'rose' | 'neutral';

export interface SeverityStyleTokens {
  badge: string;
  surface: string;
  text: string;
  nodeDone: string;
  nodeCurrent: string;
  nodeAlert: string;
  primaryButton: string;
}

export const CONTROL_SEVERITY_STYLES: Record<ControlSeverityLevel, SeverityStyleTokens> = {
  institutional: {
    badge:
      'bg-[#0B192C]/10 text-[#0B192C] border-[#0B192C]/20 dark:bg-[#C58B39]/15 dark:text-[#E5B46A] dark:border-[#C58B39]/30',
    surface:
      'border-[#0B192C]/20 bg-[#0B192C]/[0.03] text-[#0B192C] dark:border-[#C58B39]/30 dark:bg-[#C58B39]/10 dark:text-[#F3D19C]',
    text: 'text-[#0B192C] dark:text-[#C58B39]',
    nodeDone: 'bg-emerald-600 text-white border-emerald-600',
    nodeCurrent:
      'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C] dark:border-[#C58B39]',
    nodeAlert: 'bg-rose-600 text-white border-rose-600',
    primaryButton:
      'bg-[#0B192C] text-white hover:bg-[#132642] dark:bg-[#C58B39] dark:text-[#0B192C] dark:hover:bg-[#d49a47]',
  },
  emerald: {
    badge:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/60',
    surface:
      'border-emerald-200 bg-emerald-50/90 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200',
    text: 'text-emerald-700 dark:text-emerald-400',
    nodeDone: 'bg-emerald-600 text-white border-emerald-600',
    nodeCurrent: 'bg-emerald-600 text-white border-emerald-600',
    nodeAlert: 'bg-rose-600 text-white border-rose-600',
    primaryButton: 'bg-emerald-700 text-white hover:bg-emerald-800',
  },
  amber: {
    badge:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900/60',
    surface:
      'border-amber-200 bg-amber-50/90 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200',
    text: 'text-amber-700 dark:text-amber-400',
    nodeDone: 'bg-emerald-600 text-white border-emerald-600',
    nodeCurrent: 'bg-amber-500 text-white border-amber-500 dark:bg-amber-500 dark:text-slate-950',
    nodeAlert: 'bg-rose-600 text-white border-rose-600',
    primaryButton:
      'bg-[#0B192C] text-white hover:bg-[#132642] dark:bg-[#C58B39] dark:text-[#0B192C]',
  },
  rose: {
    badge:
      'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900/60',
    surface:
      'border-rose-200 bg-rose-50/90 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200',
    text: 'text-rose-700 dark:text-rose-400',
    nodeDone: 'bg-emerald-600 text-white border-emerald-600',
    nodeCurrent: 'bg-rose-600 text-white border-rose-600',
    nodeAlert: 'bg-rose-600 text-white border-rose-600',
    primaryButton: 'bg-rose-700 text-white hover:bg-rose-800',
  },
  neutral: {
    badge:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    surface:
      'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300',
    text: 'text-slate-600 dark:text-slate-400',
    nodeDone: 'bg-slate-500 text-white border-slate-500',
    nodeCurrent: 'bg-slate-500 text-white border-slate-500',
    nodeAlert: 'bg-rose-600 text-white border-rose-600',
    primaryButton: 'bg-slate-700 text-white hover:bg-slate-800',
  },
};

export interface StepMilestone {
  id: string;
  label: string;
  shortLabel: string;
  status: 'done' | 'current' | 'pending' | 'alert';
  actorUid?: string | null;
  actorName?: string | null;
  metaNote?: string | null;
}

export interface OperationControlEvaluation {
  steps: StepMilestone[];
  severity: ControlSeverityLevel;
  nextActorLabel: string | null;
  fourEyesBlockedForValidation: boolean;
  fourEyesValidationReason: string | null;
  fourEyesBlockedForCancel: boolean;
  fourEyesCancelReason: string | null;
  proofRequiredForValidation: boolean;
  proofValidationReason: string | null;
  exceedsDualThreshold: boolean;
  offlinePending: boolean;
  disputeOrVarianceAlert: string | null;
}

export function evaluateOperationControlState(
  op: Operation,
  currentUser?: AppUser | null,
  thresholdsOverride?: ReconciliationToleranceConfig
): OperationControlEvaluation {
  const thresholds = thresholdsOverride ?? getFinancialThresholds();
  const amount = Number(op.amountSent ?? op.amount ?? 0);
  const currency = op.sentCurrency ?? op.currency ?? 'USD';
  const exceedsDualThreshold =
    currency === 'USD'
      ? amount >= thresholds.dualValidationThresholdUsd
      : amount >= thresholds.dualValidationThresholdCdf;

  const wf = op.workflowState;
  const isClosed = wf === 'cloturee' || (!wf && op.status === 'termine');
  const isCancelled = wf === 'annulee' || (!wf && op.status === 'annule');
  const isDispute = wf === 'en_litige' || op.reconciliationStatus === 'ecart_signale';
  const offlinePending = op.syncStatus === 'pending';

  const hasReception = Boolean(
    op.receivedByUid ||
      op.countedByUid ||
      wf === 'recu_et_compte' ||
      wf === 'en_execution' ||
      wf === 'executee' ||
      wf === 'remise_confirmee' ||
      isClosed
  );
  const hasExecution = Boolean(
    op.executionSucceeded ||
      op.executedByUid ||
      wf === 'executee' ||
      wf === 'remise_confirmee' ||
      isClosed
  );
  const hasHandoverOrBordereau = Boolean(
    op.fundsHandedOverConfirmed ||
      op.bordereauNumber ||
      wf === 'remise_confirmee' ||
      isClosed
  );

  // Déterminer le jalon actif (0..4)
  let currentIdx = 1;
  if (isClosed) {
    currentIdx = 5;
  } else if (hasHandoverOrBordereau) {
    currentIdx = 4;
  } else if (hasExecution) {
    currentIdx = 3;
  } else if (hasReception) {
    currentIdx = 2;
  } else {
    currentIdx = 1;
  }

  const stepStatus = (idx: number, alreadyDone: boolean): StepMilestone['status'] => {
    if (isCancelled) return alreadyDone ? 'done' : 'pending';
    if (isDispute && idx === Math.min(currentIdx, 4)) return 'alert';
    if (alreadyDone && idx < currentIdx) return 'done';
    if (isClosed) return 'done';
    if (idx === currentIdx) return isDispute ? 'alert' : 'current';
    return 'pending';
  };

  const steps: StepMilestone[] = [
    {
      id: 'demande',
      label: 'Demande',
      shortLabel: 'Demande',
      status: 'done',
      actorUid: op.requestedByUid || op.createdBy || null,
      actorName: op.requestedByName || op.createdByName || null,
    },
    {
      id: 'encaissement',
      label: 'Encaissement / Comptage',
      shortLabel: 'Comptage',
      status: stepStatus(1, hasReception),
      actorUid: op.countedByUid || op.receivedByUid || null,
      actorName: op.countedByName || op.receivedByName || null,
    },
    {
      id: 'execution',
      label: 'Exécution',
      shortLabel: 'Exécution',
      status: stepStatus(2, hasExecution),
      actorUid: op.executedByUid || null,
      actorName: op.executedByName || null,
    },
    {
      id: 'remise',
      label: 'Remise / Bordereau',
      shortLabel: 'Remise',
      status: stepStatus(3, hasHandoverOrBordereau),
      actorUid: op.handedOverByUid || null,
      actorName: op.handedOverByName || (op.bordereauNumber ? 'Bordereau émis' : null),
      metaNote: op.bordereauNumber || null,
    },
    {
      id: 'validation',
      label: 'Validation supervisée',
      shortLabel: '4 yeux',
      status: isClosed
        ? 'done'
        : isDispute && currentIdx >= 4
          ? 'alert'
          : currentIdx === 4
            ? 'current'
            : 'pending',
      actorUid: op.validatedByUid || null,
      actorName: op.validatedByName || null,
    },
  ];

  const isTopHierarchy =
    currentUser?.role === 'directeur_general' || currentUser?.role === 'administrateur_systeme';

  const fourEyesBlockedForValidation = Boolean(
    !isClosed &&
      !isCancelled &&
      op.executedByUid &&
      currentUser?.uid &&
      op.executedByUid === currentUser.uid &&
      (currentUser.role === 'agent' || (exceedsDualThreshold && !isTopHierarchy))
  );

  const fourEyesValidationReason = fourEyesBlockedForValidation
    ? 'Principe des 4 yeux : vous avez exécuté cette opération. Un autre superviseur habilité doit la valider et la clôturer.'
    : null;

  const fourEyesBlockedForCancel = Boolean(
    !isCancelled &&
      ((isClosed && !isTopHierarchy) ||
        (op.executionSucceeded && op.executedByUid && op.executedByUid === currentUser?.uid && !isTopHierarchy))
  );

  const fourEyesCancelReason = isClosed && !isTopHierarchy
    ? "Opération clôturée : seul le Directeur Général ou l'Administrateur Système peut l'annuler."
    : op.executionSucceeded && op.executedByUid === currentUser?.uid && !isTopHierarchy
      ? "Principe des 4 yeux : l'exécutant ne peut pas annuler seul une transaction déjà exécutée."
      : null;

  const proofRequiredForValidation = Boolean(
    !isClosed &&
      !isCancelled &&
      exceedsDualThreshold &&
      !op.proofReference &&
      !op.externalOperatorRef &&
      !isTopHierarchy
  );

  const proofValidationReason = proofRequiredForValidation
    ? `Seuil de contrôle renforcé (${amount.toLocaleString('fr-FR')} ${currency}) : saisissez une référence justificative ou une note avant clôture.`
    : null;

  let nextActorLabel: string | null = null;
  if (isDispute) {
    nextActorLabel = "Superviseur d'agence ou DG — Résolution du litige / écart requise";
  } else if (!isClosed && !isCancelled) {
    if (currentIdx === 1) {
      nextActorLabel = 'Réceptionnaire / Caissier — Encaissement et comptage physique';
    } else if (currentIdx === 2) {
      nextActorLabel = 'Guichetier / Opérateur — Exécution de la transaction';
    } else if (currentIdx === 3) {
      nextActorLabel = 'Remettant / Guichetier — Confirmation de remise & bordereau';
    } else {
      nextActorLabel = fourEyesBlockedForValidation
        ? 'Un autre superviseur habilité — Validation 4 yeux requise (vous êtes l’exécutant)'
        : 'Superviseur habilité (4 yeux) — Validation et clôture officielle';
    }
  }

  let severity: ControlSeverityLevel = 'amber';
  if (isDispute) {
    severity = 'rose';
  } else if (isCancelled) {
    severity = 'neutral';
  } else if (isClosed && !offlinePending) {
    severity = 'emerald';
  } else if (offlinePending || !isClosed) {
    severity = 'amber';
  }

  const disputeOrVarianceAlert =
    wf === 'en_litige'
      ? op.disputeReason
        ? `Litige ouvert : ${op.disputeReason}`
        : 'Opération placée en litige — intervention supervision requise.'
      : op.reconciliationStatus === 'ecart_signale'
        ? 'Écart signalé lors du rapprochement — contrôle contradictoire requis.'
        : null;

  return {
    steps,
    severity,
    nextActorLabel,
    fourEyesBlockedForValidation,
    fourEyesValidationReason,
    fourEyesBlockedForCancel,
    fourEyesCancelReason,
    proofRequiredForValidation,
    proofValidationReason,
    exceedsDualThreshold,
    offlinePending,
    disputeOrVarianceAlert,
  };
}

export interface CashSessionControlEvaluation {
  steps: StepMilestone[];
  severity: ControlSeverityLevel;
  nextActorLabel: string | null;
  fourEyesBlocked: boolean;
  fourEyesReason: string | null;
  offlinePending: boolean;
  hasVariance: boolean;
}

export function evaluateCashSessionControlState(
  session: LocalCashSession,
  currentUser?: AppUser | null
): CashSessionControlEvaluation {
  const isValidated = session.status === 'validee';
  const hasVariance =
    session.status === 'ecart_signale' ||
    (session.varianceAmount !== null &&
      session.varianceAmount !== undefined &&
      Math.abs(session.varianceAmount) >= 0.01);
  const isClosedWaiting = session.status === 'fermee_en_attente' || session.status === 'ecart_signale';
  const offlinePending = session.syncStatus === 'pending';

  const fourEyesBlocked = Boolean(
    isClosedWaiting && currentUser?.uid && currentUser.uid === session.cashierUid
  );
  const fourEyesReason = fourEyesBlocked
    ? "Principe des 4 yeux : vous êtes le caissier titulaire de cette session. Un autre superviseur habilité (Admin d'agence ou Direction) doit contrôler et sceller la clôture."
    : null;

  const steps: StepMilestone[] = [
    {
      id: 'ouverture',
      label: 'Ouverture caisse',
      shortLabel: 'Ouverture',
      status: 'done',
      actorUid: session.cashierUid,
      actorName: session.cashierName,
    },
    {
      id: 'mouvements',
      label: 'Mouvements & Théorique',
      shortLabel: 'Mouvements',
      status: session.status === 'ouverte' ? 'current' : 'done',
      actorUid: session.cashierUid,
      actorName: session.cashierName,
    },
    {
      id: 'cloture',
      label: 'Clôture & Comptage',
      shortLabel: 'Clôture',
      status:
        session.status === 'ouverte'
          ? 'pending'
          : session.status === 'ecart_signale'
            ? 'alert'
            : 'done',
      actorUid: session.status !== 'ouverte' ? session.cashierUid : null,
      actorName: session.status !== 'ouverte' ? session.cashierName : null,
    },
    {
      id: 'validation',
      label: 'Validation 4 yeux',
      shortLabel: 'Scellement',
      status: isValidated
        ? 'done'
        : session.status === 'ecart_signale'
          ? 'alert'
          : session.status === 'fermee_en_attente'
            ? 'current'
            : 'pending',
      actorUid: session.validatedByUid || null,
      actorName: session.validatedByName || null,
    },
  ];

  let nextActorLabel: string | null = null;
  if (session.status === 'ouverte') {
    nextActorLabel = `${session.cashierName} — Comptage physique et clôture en fin de journée`;
  } else if (isClosedWaiting) {
    nextActorLabel = fourEyesBlocked
      ? 'Superviseur tiers (4 yeux) — Validation et scellement requis (auto-validation bloquée)'
      : session.status === 'ecart_signale'
        ? "Superviseur habilité (4 yeux) — Vérification de l'écart et scellement officiel"
        : 'Superviseur habilité (4 yeux) — Contrôle contradictoire et scellement officiel';
  }

  let severity: ControlSeverityLevel = 'institutional';
  if (session.status === 'ecart_signale') {
    severity = 'rose';
  } else if (isValidated && !offlinePending) {
    severity = 'emerald';
  } else if (isClosedWaiting || offlinePending) {
    severity = 'amber';
  } else {
    severity = 'institutional';
  }

  return {
    steps,
    severity,
    nextActorLabel,
    fourEyesBlocked,
    fourEyesReason,
    offlinePending,
    hasVariance,
  };
}

export interface BordereauControlEvaluation {
  steps: StepMilestone[];
  severity: ControlSeverityLevel;
  nextActorLabel: string | null;
  offlinePending: boolean;
}

export function evaluateBordereauControlState(brd: Bordereau): BordereauControlEvaluation {
  const isConfirmed = brd.status === 'recu_confirme';
  const isTransmitted = brd.status === 'transmis';
  const isCancelled = brd.status === 'annule';
  const offlinePending = brd.syncStatus === 'pending';

  const steps: StepMilestone[] = [
    {
      id: 'prepare',
      label: 'Préparation',
      shortLabel: 'Préparé',
      status: 'done',
      actorUid: brd.preparedByUid,
      actorName: brd.preparedByName,
    },
    {
      id: 'transmis',
      label: 'Transmission',
      shortLabel: 'Transmis',
      status: isConfirmed || isTransmitted ? 'done' : isCancelled ? 'pending' : 'current',
      actorUid: brd.transmittedByUid || brd.recipientUid || null,
      actorName: brd.transmittedByName || brd.recipientName || null,
    },
    {
      id: 'recu_confirme',
      label: 'Réception confirmée',
      shortLabel: 'Confirmé',
      status: isConfirmed ? 'done' : isTransmitted ? 'current' : 'pending',
      actorUid: brd.receivedByUid || null,
      actorName: brd.receivedByName || null,
    },
  ];

  let nextActorLabel: string | null = null;
  if (brd.status === 'prepare') {
    nextActorLabel = 'Opérateur / Caissier — Transmettre le bordereau au destinataire';
  } else if (brd.status === 'transmis') {
    nextActorLabel = `${brd.recipientName || 'Supervision / Contrepartie'} — Confirmer la réception physique`;
  }

  const severity: ControlSeverityLevel = isCancelled
    ? 'neutral'
    : isConfirmed && !offlinePending
      ? 'emerald'
      : 'amber';

  return {
    steps,
    severity,
    nextActorLabel,
    offlinePending,
  };
}
