import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileCheck2,
  FileSpreadsheet,
  Printer,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LocalSmsOperation } from '../../../lib/db';
import {
  confirmBordereauReception,
  createBordereau,
  recordBordereauPrint,
  transmitBordereau,
} from '../../../services/BordereauService';
import { hasExchangePermission, hasOperationPermission } from '../../../services/OperationPermissionService';
import {
  cancelServiceOperation,
  confirmFundsHandover,
  confirmPaymentReceived,
  declareClientPayment,
  flagOperationDispute,
  getServiceCategoryLabel,
  getWorkflowStateLabel,
  reconcileServiceOperation,
  recordCashReceptionAndCount,
  recordClientConsentDecision,
  resolveOperationDispute,
  validateOrCloseServiceOperation,
} from '../../../services/ServiceOperationWorkflowService';
import {
  BordereauStepper,
  ControlNoticeBanner,
  OperationWorkflowStepper,
} from '../../../components/common/InternalControlStepper';
import ActorBadge from '../../../components/common/ActorBadge';
import { CheckboxOtherOption, SelectWithOther } from '../../../components/common/FormChoiceControls';
import OfficialLogo from '../../../components/common/OfficialLogo';
import type { AppUser } from '../../../types/auth';
import type { Bordereau, BordereauType, Operation } from '../../../types/operation';
import {
  CONTROL_SEVERITY_STYLES,
  evaluateBordereauControlState,
  evaluateOperationControlState,
} from '../../../utils/internalControlVisuals';
import { appendCustomPrecision } from '../../../utils/customFormChoices';

/* -------------------------------------------------------------------------- */
/* Modal Chaîne de Traçabilité Complète + Actions Contextuelles               */
/* -------------------------------------------------------------------------- */

export function OperationCustodyModal({
  operation,
  currentUser,
  onClose,
  onUpdated,
  onNotify,
}: {
  operation: Operation;
  currentUser: AppUser | null;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [countSummary, setCountSummary] = useState(operation.countedDenominationsSummary || '');
  const [proofRefInput, setProofRefInput] = useState(operation.proofReference || '');
  const [reasonInput, setReasonInput] = useState('');

  const canReceive = hasOperationPermission(currentUser, 'op.receive_cash');
  const canCount = hasOperationPermission(currentUser, 'op.count_cash');
  const canServeCash = hasOperationPermission(currentUser, 'op.serve_cash');
  const canConfirmHandover = hasOperationPermission(currentUser, 'op.confirm_handover');
  const canSupervise = hasOperationPermission(currentUser, 'op.supervise_validate');
  const canCancel = hasOperationPermission(currentUser, 'op.cancel_operation');
  const canReconcile = hasOperationPermission(currentUser, 'op.reconcile');

  const isLocked =
    operation.workflowState === 'cloturee' || operation.workflowState === 'annulee';

  const controlEval = useMemo(
    () => evaluateOperationControlState(operation, currentUser),
    [operation, currentUser],
  );

  const runAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      await onUpdated();
      onNotify('success', successMsg);
      onClose();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Action refusée ou impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs print:hidden">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-[11px] font-mono font-bold text-[#0B192C] dark:text-[#C58B39]">
                {operation.operationNumber} · {getServiceCategoryLabel(operation.serviceCategory)}
              </p>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${
                  CONTROL_SEVERITY_STYLES[controlEval.severity].badge
                }`}
              >
                {getWorkflowStateLabel(operation.workflowState)}
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {operation.title}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Lieu : {operation.locationLabel || operation.agencyName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Frise de contrôle interne en 5 jalons & alertes proactives */}
        <OperationWorkflowStepper operation={operation} currentUser={currentUser} />

        {/* Grille des intervenants & montants */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">1. Demandeur</p>
            <ActorBadge
              uid={operation.requestedByUid || operation.createdBy}
              name={operation.requestedByName || operation.createdByName || '—'}
              size="xs"
              maxNameLength={20}
              fallbackLabel="—"
              className="text-slate-900 dark:text-white"
            />
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">2. Réceptionnaire fonds</p>
            {operation.receivedByName ? (
              <ActorBadge
                uid={operation.receivedByUid}
                name={operation.receivedByName}
                size="xs"
                maxNameLength={20}
                className="text-slate-900 dark:text-white"
              />
            ) : (
              <p className="font-semibold text-slate-500 dark:text-slate-400">En attente</p>
            )}
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">3. Compteur physique</p>
            {operation.countedByName ? (
              <div className="flex flex-wrap items-center gap-1.5 text-slate-900 dark:text-white">
                <ActorBadge
                  uid={operation.countedByUid}
                  name={operation.countedByName}
                  size="xs"
                  maxNameLength={18}
                />
                {operation.countedDenominationsSummary && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    ({operation.countedDenominationsSummary})
                  </span>
                )}
              </div>
            ) : (
              <p className="font-semibold text-slate-500 dark:text-slate-400">Non compté</p>
            )}
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">4. Exécuteur transaction</p>
            {operation.executedByName ? (
              <div className="flex flex-wrap items-center gap-1.5 text-slate-900 dark:text-white">
                <ActorBadge
                  uid={operation.executedByUid}
                  name={operation.executedByName}
                  size="xs"
                  maxNameLength={18}
                />
                {operation.executionSucceeded && (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    (Réussie)
                  </span>
                )}
              </div>
            ) : (
              <p className="font-semibold text-slate-500 dark:text-slate-400">Non exécutée</p>
            )}
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">5. Remettant des fonds</p>
            <div className="flex flex-wrap items-center gap-1.5 text-slate-900 dark:text-white">
              {operation.handedOverByName ? (
                <ActorBadge
                  uid={operation.handedOverByUid}
                  name={operation.handedOverByName}
                  size="xs"
                  maxNameLength={18}
                />
              ) : (
                <span className="font-semibold text-slate-500 dark:text-slate-400">En attente</span>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                · {operation.fundsHandedOverConfirmed ? 'Remise confirmée' : 'Non confirmée'}
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400">6. Réseau / Compte</p>
            <p className="font-semibold text-slate-900 dark:text-white">
              {operation.operatorName || 'Caisse'} {operation.accountNumber ? `· ${operation.accountNumber}` : ''}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 tabular-nums">
            <p className="text-[10px] font-bold uppercase text-slate-400">7. Envoyé / Reçu &amp; Commission</p>
            <p className="font-semibold text-slate-900 dark:text-white">
              {(operation.amountSent ?? operation.amount ?? 0).toLocaleString('fr-FR')}{' '}
              {operation.sentCurrency ?? operation.currency} →{' '}
              {(operation.amountReceived ?? operation.amountSent ?? operation.amount ?? 0).toLocaleString('fr-FR')}{' '}
              {operation.receivedCurrency ?? operation.sentCurrency ?? operation.currency}
            </p>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              Commission : {(operation.commissionAmount ?? 0).toLocaleString('fr-FR')}{' '}
              {operation.commissionCurrency || operation.sentCurrency || operation.currency}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-400">8. Preuve &amp; Bordereau</p>
            <p className="font-semibold text-slate-900 dark:text-white">
              {operation.proofReference || operation.externalOperatorRef || 'Aucune réf.'}
            </p>
            <p className="text-[11px] text-slate-500">
              {operation.bordereauNumber ? `Bordereau ${operation.bordereauNumber}` : 'Sans bordereau'} ·{' '}
              {operation.reconciliationStatus === 'rapproche'
                ? 'Rapprochée'
                : operation.reconciliationStatus === 'ecart_signale'
                  ? 'Écart signalé'
                  : 'Non rapprochée'}
            </p>
          </div>
        </div>

        {/* Détails spécifiques Change / Achat-Vente virtuel / Marge / Consentement */}
        {(operation.commissionRate != null ||
          operation.unitMargin != null ||
          operation.consentStatus ||
          operation.paymentStatus) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
              <p className="text-[10px] font-bold uppercase text-slate-400">Commission (%)</p>
              <p className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {operation.commissionRate ?? 0} % · {(operation.commissionAmount ?? 0).toLocaleString('fr-FR')}{' '}
                {operation.commissionCurrency || operation.sentCurrency || operation.currency}
              </p>
              {operation.commissionMode && (
                <p className="text-[10px] text-slate-500">
                  {operation.commissionMode === 'deduit_du_montant'
                    ? 'Déduite du montant envoyé'
                    : 'Ajoutée au montant à payer'}
                </p>
              )}
            </div>
            {operation.unitMargin != null && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-400">Marge commerciale (CDF/$)</p>
                <p className={`font-mono font-bold mt-0.5 tabular-nums ${
                  operation.unitMargin < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                }`}>
                  {operation.unitMargin.toLocaleString('fr-FR')} CDF/USD
                  {operation.totalProfit != null
                    ? ` (total : ${operation.totalProfit.toLocaleString('fr-FR')} CDF)`
                    : ''}
                </p>
              </div>
            )}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
              <p className="text-[10px] font-bold uppercase text-slate-400">Consentement &amp; Paiement</p>
              <p className="font-bold text-slate-900 dark:text-white mt-0.5">
                Accord : {operation.consentStatus || 'non_requis'} · Paiement : {operation.paymentStatus || 'en_attente'}
              </p>
              <p className="text-[10px] text-slate-500">
                Remise / crédit : {operation.deliveryStatus || (operation.fundsHandedOverConfirmed ? 'remis_credite' : 'en_attente')}
              </p>
            </div>
          </div>
        )}

        {/* Chronologie d'étapes */}
        {operation.stepHistory && operation.stepHistory.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Journal de traçabilité ({operation.stepHistory.length} étape(s))
            </p>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {operation.stepHistory.map((evt) => (
                <div key={evt.id} className="flex items-start justify-between gap-2 text-[11px]">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {evt.label}
                      </span>
                      {evt.actorName && (
                        <ActorBadge
                          uid={evt.actorUid}
                          name={evt.actorName}
                          size="xxs"
                          maxNameLength={16}
                          className="text-slate-600 dark:text-slate-300"
                        />
                      )}
                    </div>
                    {evt.notes && (
                      <p className="text-slate-500 dark:text-slate-400">{evt.notes}</p>
                    )}
                  </div>
                  <span className="shrink-0 tabular-nums text-slate-400">
                    {new Date(evt.timestamp).toLocaleTimeString('fr-FR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Zone d'actions workflow permissionnées */}
        {currentUser && !isLocked && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Actions de suivi autorisées pour votre profil
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {canCount && (
                <input
                  type="text"
                  value={countSummary}
                  onChange={(e) => setCountSummary(e.target.value)}
                  placeholder="Détail comptage coupures (optionnel)"
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1.5 text-xs text-slate-900 dark:text-white"
                />
              )}
              {canConfirmHandover && (
                <input
                  type="text"
                  value={proofRefInput}
                  onChange={(e) => setProofRefInput(e.target.value)}
                  placeholder="Référence preuve / SMS / Reçu"
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1.5 text-xs text-slate-900 dark:text-white"
                />
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {(canReceive || canCount) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () =>
                        recordCashReceptionAndCount(
                          operation.id,
                          {
                            markReceived: canReceive && !operation.receivedByUid,
                            markCounted: canCount,
                            countedDenominationsSummary: countSummary,
                          },
                          currentUser,
                        ),
                      'Réception et/ou comptage enregistré(s).',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-3 py-2 sm:py-1.5 text-xs font-bold text-blue-800 dark:text-blue-200 hover:bg-blue-100"
                >
                  {canReceive && !operation.receivedByUid ? 'Recevoir & Compter' : 'Certifier comptage'}
                </button>
              )}

              {(operation.consentStatus === 'en_attente' || operation.consentStatus === 'invalide') && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () => recordClientConsentDecision(operation.id, { decision: 'accepte' }, currentUser),
                        'Consentement client enregistré.',
                      )
                    }
                    className="min-h-[42px] sm:min-h-0 rounded-lg bg-emerald-700 px-3 py-2 sm:py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    Confirmer accord client
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () => recordClientConsentDecision(operation.id, { decision: 'refuse', reason: reasonInput }, currentUser),
                        'Refus client enregistré.',
                      )
                    }
                    className="min-h-[42px] sm:min-h-0 rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 sm:py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300"
                  >
                    Refus client
                  </button>
                </>
              )}

              {operation.paymentStatus !== 'confirme' &&
                (hasExchangePermission(currentUser, 'op.confirm_payment') || canReceive || canSupervise) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () => confirmPaymentReceived(operation.id, { reference: proofRefInput }, currentUser),
                        'Réception du paiement confirmée (événement distinct de la remise).',
                      )
                    }
                    className="min-h-[42px] sm:min-h-0 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 sm:py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-200"
                  >
                    Confirmer paiement reçu
                  </button>
                )}

              {operation.paymentStatus === 'en_attente' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () => declareClientPayment(operation.id, { reference: proofRefInput }, currentUser),
                      'Paiement déclaré (non confirmé, aucun crédit automatique).',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 sm:py-1.5 text-xs font-bold text-amber-800 dark:text-amber-200"
                >
                  Déclarer paiement
                </button>
              )}

              {canConfirmHandover && !operation.fundsHandedOverConfirmed && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () =>
                        confirmFundsHandover(
                          operation.id,
                          {
                            alsoServeCash: canServeCash,
                            proofReference: proofRefInput,
                          },
                          currentUser,
                        ),
                      'Remise effective des fonds confirmée.',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg bg-emerald-600 px-3 py-2 sm:py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  Confirmer remise des fonds
                </button>
              )}

              {canSupervise && (
                <button
                  type="button"
                  disabled={busy || controlEval.fourEyesBlockedForValidation}
                  title={controlEval.fourEyesValidationReason || undefined}
                  onClick={() =>
                    void runAction(
                      () => validateOrCloseServiceOperation(operation.id, {}, currentUser),
                      'Opération validée et clôturée.',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3.5 py-2 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C] disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {controlEval.fourEyesBlockedForValidation
                    ? 'Validation 4 yeux (autre superviseur requis)'
                    : 'Valider & Clôturer'}
                </button>
              )}
            </div>

            {canCancel && controlEval.fourEyesBlockedForCancel && controlEval.fourEyesCancelReason && (
              <ControlNoticeBanner
                severity="amber"
                title="Annulation restreinte (4 yeux)"
                message={controlEval.fourEyesCancelReason}
                icon="lock"
              />
            )}

            {/* Litige ou annulation */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="Motif (si signalement litige, résolution ou annulation)..."
                className="min-h-[42px] sm:min-h-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1.5 text-xs text-slate-900 dark:text-white"
              />
              {operation.workflowState === 'en_litige' && (canSupervise || canReconcile) ? (
                <button
                  type="button"
                  disabled={busy || !reasonInput.trim()}
                  onClick={() =>
                    void runAction(
                      () =>
                        resolveOperationDispute(
                          operation.id,
                          { resolutionNote: reasonInput, targetState: 'cloturee' },
                          currentUser,
                        ),
                      'Litige résolu et opération clôturée.',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C] disabled:opacity-40"
                >
                  Résoudre litige
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || !reasonInput.trim()}
                  onClick={() =>
                    void runAction(
                      () => flagOperationDispute(operation.id, reasonInput, currentUser),
                      'Opération placée en litige.',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 sm:py-1.5 text-xs font-bold text-rose-800 dark:text-rose-300 disabled:opacity-40"
                >
                  Signaler litige
                </button>
              )}
              {canCancel && (
                <button
                  type="button"
                  disabled={busy || !reasonInput.trim() || controlEval.fourEyesBlockedForCancel}
                  title={controlEval.fourEyesCancelReason || undefined}
                  onClick={() =>
                    void runAction(
                      () => cancelServiceOperation(operation.id, reasonInput, currentUser),
                      'Opération annulée avec motif archivé.',
                    )
                  }
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 sm:py-1.5 text-xs font-bold text-rose-800 dark:text-rose-300 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Annuler opération
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Section 5 : Bordereaux (Préparation, Transmission, Réception, Impression)  */
/* -------------------------------------------------------------------------- */

export function BordereauxSection({
  operations,
  bordereaux,
  agencyId,
  agencyName,
  currentUser,
  onReload,
  onNotify,
}: {
  operations: Operation[];
  bordereaux: Bordereau[];
  agencyId: string;
  agencyName: string;
  currentUser: AppUser | null;
  onReload: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const canPrepare = hasOperationPermission(currentUser, 'op.prepare_bordereau');
  const canTransmit = hasOperationPermission(currentUser, 'op.transmit_bordereau');
  const canPrint = hasOperationPermission(currentUser, 'op.print_bordereaux');
  const canConfirmReceipt =
    hasOperationPermission(currentUser, 'op.supervise_validate') ||
    hasOperationPermission(currentUser, 'op.confirm_handover');

  const [selectedOpIds, setSelectedOpIds] = useState<string[]>([]);
  const [bordereauType, setBordereauType] = useState<BordereauType>('mixte');
  const [bordereauTypeCustomActive, setBordereauTypeCustomActive] = useState(false);
  const [bordereauTypeCustom, setBordereauTypeCustom] = useState('');
  const [otherOpEnabled, setOtherOpEnabled] = useState(false);
  const [otherOpLabel, setOtherOpLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [recipientById, setRecipientById] = useState<Record<string, string>>({});
  const [printingBordereau, setPrintingBordereau] = useState<Bordereau | null>(null);
  const [busy, setBusy] = useState(false);

  const eligibleOps = useMemo(
    () =>
      operations.filter(
        (op) =>
          !op.bordereauId &&
          op.workflowState !== 'annulee' &&
          op.status !== 'annule' &&
          (!agencyId || op.agencyId === agencyId),
      ),
    [operations, agencyId],
  );

  const handleToggleOp = (opId: string) => {
    setSelectedOpIds((prev) =>
      prev.includes(opId) ? prev.filter((id) => id !== opId) : [...prev, opId],
    );
  };

  const handleCreate = async () => {
    if (!currentUser) return;
    setBusy(true);
    try {
      let enrichedNotes = notes.trim();
      if (bordereauTypeCustomActive && bordereauTypeCustom.trim()) {
        enrichedNotes = appendCustomPrecision(
          enrichedNotes,
          'Catégorie bordereau',
          bordereauTypeCustom,
        );
      }
      if (otherOpEnabled && otherOpLabel.trim()) {
        enrichedNotes = appendCustomPrecision(
          enrichedNotes,
          'Référence additionnelle',
          otherOpLabel,
        );
      }

      const brd = await createBordereau(
        {
          agencyId: agencyId || currentUser.agencyId || 'siege',
          agencyName: agencyName || 'Agence',
          type: bordereauType,
          operationIds: selectedOpIds,
          notes: enrichedNotes,
        },
        currentUser,
      );
      setSelectedOpIds([]);
      setNotes('');
      setBordereauTypeCustomActive(false);
      setBordereauTypeCustom('');
      setOtherOpEnabled(false);
      setOtherOpLabel('');
      await onReload();
      onNotify('success', `Bordereau ${brd.bordereauNumber} préparé (${brd.operationIds.length} op.).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur création bordereau.');
    } finally {
      setBusy(false);
    }
  };

  const handleTransmit = async (brd: Bordereau) => {
    if (!currentUser) return;
    const recipientName = (recipientById[brd.id] || '').trim() || 'Supervision / Direction';
    setBusy(true);
    try {
      await transmitBordereau(brd.id, { recipientName }, currentUser);
      await onReload();
      onNotify('success', `Bordereau ${brd.bordereauNumber} transmis à ${recipientName}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur transmission.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReceipt = async (brd: Bordereau) => {
    if (!currentUser) return;
    setBusy(true);
    try {
      await confirmBordereauReception(brd.id, 'Réception vérifiée et conforme', currentUser);
      await onReload();
      onNotify('success', `Réception du bordereau ${brd.bordereauNumber} confirmée.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur confirmation.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenPrint = async (brd: Bordereau) => {
    if (!currentUser) return;
    setPrintingBordereau(brd);
    try {
      await recordBordereauPrint(brd.id, currentUser);
      await onReload();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Impression refusée.');
    }
  };

  return (
    <div className="space-y-4">
      {canPrepare && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Préparer un nouveau bordereau ({eligibleOps.length} opération(s) éligible(s))
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Regroupez les opérations non encore rattachées dans un bordereau numéroté.
              </p>
            </div>
            <div className="w-full sm:w-72">
              <SelectWithOther
                value={bordereauType}
                onChange={(val) => setBordereauType(val as BordereauType)}
                options={[
                  { value: 'mixte', label: 'Mixte (toutes catégories)' },
                  { value: 'depot_physique', label: 'Dépôt physique' },
                  { value: 'retrait_physique', label: 'Retrait physique' },
                  { value: 'change_virtuel', label: 'Change virtuel' },
                  { value: 'achat_virtuel', label: 'Achat virtuel' },
                  { value: 'vente_virtuelle', label: 'Vente virtuelle' },
                  { value: 'change_cash', label: 'Change Cash' },
                ]}
                mode="enum"
                customActive={bordereauTypeCustomActive}
                onCustomActiveChange={setBordereauTypeCustomActive}
                customValue={bordereauTypeCustom}
                onCustomValueChange={setBordereauTypeCustom}
                otherButtonLabel="+"
                otherPlaceholder="Précisez le type ou lot du bordereau..."
              />
            </div>
          </div>

          {eligibleOps.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
              Toutes les opérations actives sont déjà rattachées à un bordereau.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {eligibleOps.slice(0, 30).map((op) => {
                  const checked = selectedOpIds.includes(op.id);
                  return (
                    <label
                      key={op.id}
                      className="flex min-h-[44px] sm:min-h-0 items-center justify-between gap-3 px-3 py-2.5 sm:py-2 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleOp(op.id)}
                          className="h-4 w-4 rounded border-slate-300"
                        />
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {op.operationNumber}
                          </span>{' '}
                          <span className="text-slate-600 dark:text-slate-300">
                            · {op.title}
                          </span>
                        </div>
                      </div>
                      <span className="font-bold tabular-nums shrink-0 text-slate-900 dark:text-white">
                        {(op.amountSent ?? op.amount ?? 0).toLocaleString('fr-FR')}{' '}
                        {op.sentCurrency ?? op.currency ?? 'USD'}
                      </span>
                    </label>
                  );
                })}
              </div>

              <CheckboxOtherOption
                checked={otherOpEnabled}
                onToggle={(checked) => {
                  setOtherOpEnabled(checked);
                  if (!checked) setOtherOpLabel('');
                }}
                customValue={otherOpLabel}
                onCustomValueChange={setOtherOpLabel}
                label="Autre pièce ou référence manuelle à joindre (+)"
                description="Ajoutez un numéro de dossier papier, reçu ou pièce annexe au bordereau."
                placeholder="Ex. Reçu manuel N°452, pli scellé banque..."
              />
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observations du bordereau..."
              className="min-h-[42px] sm:min-h-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
            />
            <button
              type="button"
              disabled={busy || selectedOpIds.length === 0}
              onClick={() => void handleCreate()}
              className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2.5 sm:py-2 text-xs font-bold text-white dark:text-[#0B192C] disabled:opacity-40 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              Générer bordereau ({selectedOpIds.length})
            </button>
          </div>
        </div>
      )}

      {/* Liste des bordereaux */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Registre des Bordereaux ({bordereaux.length})
        </h3>
        {bordereaux.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">Aucun bordereau enregistré.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {bordereaux.map((brd) => {
              const brdEval = evaluateBordereauControlState(brd);
              return (
              <div
                key={brd.id}
                className="py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {brd.bordereauNumber}
                    </span>
                    <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                      {brd.operationIds.length} op.
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${
                        CONTROL_SEVERITY_STYLES[brdEval.severity].badge
                      }`}
                    >
                      {brd.status === 'recu_confirme'
                        ? 'Reçu & Confirmé'
                        : brd.status === 'transmis'
                          ? 'Transmis · Attente réception'
                          : 'Préparé · Attente transmission'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600 dark:text-slate-300 tabular-nums">
                    <span>
                      Totaux : <strong>{brd.totalAmountUSD.toLocaleString('fr-FR')} USD</strong> ·{' '}
                      <strong>{brd.totalAmountCDF.toLocaleString('fr-FR')} CDF</strong>
                    </span>
                    <ActorBadge
                      uid={brd.preparedByUid}
                      name={brd.preparedByName}
                      prefixLabel="Préparé par"
                      size="xxs"
                      maxNameLength={16}
                    />
                    {brd.transmittedByName && (
                      <ActorBadge
                        uid={brd.transmittedByUid}
                        name={brd.transmittedByName}
                        prefixLabel="Transmis par"
                        size="xxs"
                        maxNameLength={16}
                      />
                    )}
                    {brd.receivedByName && (
                      <ActorBadge
                        uid={brd.receivedByUid}
                        name={brd.receivedByName}
                        prefixLabel="Reçu par"
                        size="xxs"
                        maxNameLength={16}
                      />
                    )}
                  </div>
                  <BordereauStepper bordereau={brd} />
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {brd.status === 'prepare' && canTransmit && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={recipientById[brd.id] || ''}
                        onChange={(e) =>
                          setRecipientById((p) => ({ ...p, [brd.id]: e.target.value }))
                        }
                        placeholder="Destinataire..."
                        className="min-h-[42px] sm:min-h-0 w-36 sm:w-32 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTransmit(brd)}
                        className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 sm:px-2.5 sm:py-1 text-xs font-bold text-white dark:text-[#0B192C]"
                      >
                        <Send className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        Transmettre
                      </button>
                    </div>
                  )}

                  {brd.status === 'transmis' && canConfirmReceipt && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmReceipt(brd)}
                      className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 sm:px-2.5 sm:py-1 text-xs font-bold text-white dark:text-[#0B192C]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      Confirmer réception
                    </button>
                  )}

                  {canPrint && (
                    <button
                      type="button"
                      onClick={() => void handleOpenPrint(brd)}
                      className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 sm:px-2.5 sm:py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Printer className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      Imprimer ({brd.printedCount || 0})
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Aperçu d'Impression Sûr (React JSX + window.print) */}
      {printingBordereau && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white text-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-start gap-3 min-w-0">
                <OfficialLogo size="lg" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold tracking-widest uppercase text-amber-700">
                    Ets AMANI · BORDEREAU OFFICIEL
                  </p>
                  <h3 className="font-mono text-lg font-black tabular-nums">{printingBordereau.bordereauNumber}</h3>
                  <p className="text-xs text-slate-600">
                    Agence : {printingBordereau.agencyName} · Date :{' '}
                    <span className="font-mono tabular-nums">
                      {new Date(printingBordereau.createdAt).toLocaleString('fr-FR')}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] px-3 py-2 sm:py-1.5 text-xs font-bold text-white"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Lancer impression
                </button>
                <button
                  type="button"
                  onClick={() => setPrintingBordereau(null)}
                  className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 sm:py-1.5 text-xs font-semibold"
                >
                  Fermer
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div>
                <strong>Total USD :</strong>{' '}
                <span className="font-mono font-bold tabular-nums">
                  {printingBordereau.totalAmountUSD.toLocaleString('fr-FR')} USD
                </span>
              </div>
              <div>
                <strong>Total CDF :</strong>{' '}
                <span className="font-mono font-bold tabular-nums">
                  {printingBordereau.totalAmountCDF.toLocaleString('fr-FR')} CDF
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <strong>Préparé par :</strong>
                <ActorBadge
                  uid={printingBordereau.preparedByUid}
                  name={printingBordereau.preparedByName}
                  size="xxs"
                  maxNameLength={20}
                />
              </div>
              <div>
                <strong>Transmis à :</strong> {printingBordereau.recipientName || '—'}
              </div>
            </div>

            <div>
              <p className="text-xs font-bold uppercase text-slate-500 mb-2">
                Opérations incluses ({printingBordereau.operationNumbers.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {printingBordereau.operationNumbers.map((num) => (
                  <span
                    key={num}
                    className="rounded border border-slate-300 px-2 py-0.5 font-mono text-xs font-semibold"
                  >
                    {num}
                  </span>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-6 border-t border-slate-200 text-center text-[11px] text-slate-600">
              <div>
                <p className="font-bold">Signature Préparateur</p>
                <div className="mt-6 border-b border-slate-400" />
              </div>
              <div>
                <p className="font-bold">Signature Transport / Transmetteur</p>
                <div className="mt-6 border-b border-slate-400" />
              </div>
              <div>
                <p className="font-bold">Visa Réception / Direction</p>
                <div className="mt-6 border-b border-slate-400" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Section 7 : Rapprochement et Contrôle                                      */
/* -------------------------------------------------------------------------- */

export function RapprochementControlSection({
  operations,
  smsOperations,
  currentUser,
  onReload,
  onNotify,
  onInspectOperation,
}: {
  operations: Operation[];
  smsOperations: LocalSmsOperation[];
  currentUser: AppUser | null;
  onReload: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
  onInspectOperation: (op: Operation) => void;
}) {
  const canReconcile = hasOperationPermission(currentUser, 'op.reconcile');
  const canSupervise = hasOperationPermission(currentUser, 'op.supervise_validate');
  const canViewReports = hasOperationPermission(currentUser, 'op.view_reports');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedSmsByOp, setSelectedSmsByOp] = useState<Record<string, string>>({});
  const [manualSmsRefByOp, setManualSmsRefByOp] = useState<Record<string, string>>({});
  const [discrepancyByOp, setDiscrepancyByOp] = useState<Record<string, string>>({});
  const [filterMode, setFilterMode] = useState<'a_controler' | 'litiges' | 'toutes'>('a_controler');

  const displayedOps = useMemo(() => {
    return operations.filter((op) => {
      if (filterMode === 'litiges') {
        return op.workflowState === 'en_litige' || op.reconciliationStatus === 'ecart_signale';
      }
      if (filterMode === 'a_controler') {
        return (
          op.reconciliationStatus !== 'rapproche' ||
          op.workflowState !== 'cloturee'
        ) && op.workflowState !== 'annulee';
      }
      return true;
    });
  }, [operations, filterMode]);

  const handleReconcile = async (op: Operation, status: 'rapproche' | 'ecart_signale') => {
    if (!currentUser) return;
    setBusyId(op.id);
    try {
      const rawChoice = selectedSmsByOp[op.id] || op.linkedSmsOperationId || '';
      const isOtherSms = rawChoice === '__autre__';
      const smsId = isOtherSms || !rawChoice ? null : rawChoice;
      const manualRef = (manualSmsRefByOp[op.id] || '').trim();
      const discrepancy = Number(discrepancyByOp[op.id] || 0);
      let baseNote =
        status === 'rapproche'
          ? `Rapprochement validé${smsId ? ` avec SMS ${smsId}` : ''}`
          : `Écart signalé (${discrepancy})`;
      if (isOtherSms && manualRef) {
        baseNote = appendCustomPrecision(baseNote, 'Preuve / SMS manuel', manualRef);
      }
      await reconcileServiceOperation(
        op.id,
        {
          reconciliationStatus: status,
          linkedSmsOperationId: smsId,
          discrepancyAmount: Number.isFinite(discrepancy) ? discrepancy : 0,
          notes: baseNote,
        },
        currentUser,
      );
      await onReload();
      onNotify('success', `Rapprochement enregistré sur ${op.operationNumber}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur rapprochement.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Numero',
      'Categorie',
      'Etat',
      'Agence',
      'Demandeur',
      'Executeur',
      'Operateur',
      'Montant_Envoye',
      'Devise',
      'Commission',
      'Rapprochement',
      'Bordereau',
    ].join(';');
    const lines = displayedOps.map((op) =>
      [
        op.operationNumber,
        getServiceCategoryLabel(op.serviceCategory),
        getWorkflowStateLabel(op.workflowState),
        op.agencyName,
        op.requestedByName || op.createdByName,
        op.executedByName || '',
        op.operatorName || '',
        op.amountSent ?? op.amount ?? 0,
        op.sentCurrency ?? op.currency ?? 'USD',
        op.commissionAmount ?? 0,
        op.reconciliationStatus || 'non_rapproche',
        op.bordereauNumber || '',
      ]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(';'),
    );
    const csv = [header, ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rapprochement-operations-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none">
          {(
            [
              { id: 'a_controler', label: 'À contrôler / rapprocher' },
              { id: 'litiges', label: 'Litiges & Écarts' },
              { id: 'toutes', label: 'Toutes' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id)}
              className={`min-h-[42px] sm:min-h-0 whitespace-nowrap shrink-0 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold transition ${
                filterMode === f.id
                  ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {canViewReports && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 sm:py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter rapport CSV
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        {displayedOps.length === 0 ? (
          <div className="py-8 text-center">
            <ClipboardCheck className="mx-auto h-7 w-7 text-emerald-500 mb-2" />
            <p className="text-xs font-medium text-slate-500">
              Aucune opération en attente de contrôle dans ce filtre.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {displayedOps.slice(0, 40).map((op) => (
              <div
                key={op.id}
                className="py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {op.operationNumber}
                    </span>
                    <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold">
                      {getServiceCategoryLabel(op.serviceCategory)}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        op.reconciliationStatus === 'rapproche'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : op.reconciliationStatus === 'ecart_signale'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {op.reconciliationStatus === 'rapproche'
                        ? 'Rapprochée'
                        : op.reconciliationStatus === 'ecart_signale'
                          ? 'Écart signalé'
                          : 'Non rapprochée'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-slate-800 dark:text-slate-100">
                    <span className="tabular-nums">
                      {(op.amountSent ?? op.amount ?? 0).toLocaleString('fr-FR')}{' '}
                      {op.sentCurrency ?? op.currency}
                    </span>
                    <ActorBadge
                      uid={op.requestedByUid || op.createdBy}
                      name={op.requestedByName || op.createdByName}
                      size="xxs"
                      maxNameLength={16}
                    />
                    {op.externalOperatorRef && (
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        · Réf {op.externalOperatorRef}
                      </span>
                    )}
                  </div>
                  <OperationWorkflowStepper operation={op} currentUser={currentUser} compact />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canReconcile && (
                    <>
                      <select
                        value={selectedSmsByOp[op.id] ?? op.linkedSmsOperationId ?? ''}
                        onChange={(e) =>
                          setSelectedSmsByOp((p) => ({ ...p, [op.id]: e.target.value }))
                        }
                        className="min-h-[42px] sm:min-h-0 flex-1 sm:flex-none sm:max-w-[190px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1 text-xs sm:text-[11px]"
                      >
                        <option value="">Lier un SMS opérateur...</option>
                        {smsOperations.slice(0, 25).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.operator.toUpperCase()} {s.amount} {s.currency} ({s.transactionReference || s.id.slice(-5)})
                          </option>
                        ))}
                        <option value="__autre__">+ Autre référence / preuve manuelle...</option>
                      </select>
                      {selectedSmsByOp[op.id] === '__autre__' && (
                        <input
                          type="text"
                          value={manualSmsRefByOp[op.id] || ''}
                          onChange={(e) =>
                            setManualSmsRefByOp((p) => ({ ...p, [op.id]: e.target.value }))
                          }
                          placeholder="Saisir réf. SMS / bordereau..."
                          className="min-h-[42px] sm:min-h-0 w-44 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] text-slate-900 dark:text-white"
                        />
                      )}
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Écart"
                        value={discrepancyByOp[op.id] || ''}
                        onChange={(e) =>
                          setDiscrepancyByOp((p) => ({ ...p, [op.id]: e.target.value }))
                        }
                        className="min-h-[42px] sm:min-h-0 w-24 sm:w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={busyId === op.id}
                        onClick={() => void handleReconcile(op, 'rapproche')}
                        className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 sm:px-2.5 sm:py-1 text-xs sm:text-[11px] font-bold text-white"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        Rapprocher
                      </button>
                      <button
                        type="button"
                        disabled={busyId === op.id}
                        onClick={() => void handleReconcile(op, 'ecart_signale')}
                        className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 sm:px-2.5 sm:py-1 text-xs sm:text-[11px] font-bold text-rose-700 dark:text-rose-300"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        Écart
                      </button>
                    </>
                  )}
                  {(canSupervise || canReconcile) && (
                    <button
                      type="button"
                      onClick={() => onInspectOperation(op)}
                      className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 sm:px-2.5 sm:py-1 text-xs sm:text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <FileCheck2 className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      Contrôler
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
