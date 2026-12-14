import { AlertTriangle, Check, Lock, ShieldAlert, ShieldCheck, WifiOff } from 'lucide-react';
import ActorBadge from './ActorBadge';
import type { LocalCashSession } from '../../lib/db';
import type { AppUser } from '../../types/auth';
import type { Bordereau, Operation } from '../../types/operation';
import {
  CONTROL_SEVERITY_STYLES,
  evaluateBordereauControlState,
  evaluateCashSessionControlState,
  evaluateOperationControlState,
  type ControlSeverityLevel,
  type StepMilestone,
} from '../../utils/internalControlVisuals';

export function ControlNoticeBanner({
  severity,
  title,
  message,
  icon = 'shield',
}: {
  severity: ControlSeverityLevel;
  title?: string;
  message: string;
  icon?: 'shield' | 'lock' | 'alert' | 'offline' | 'check';
}) {
  const styles = CONTROL_SEVERITY_STYLES[severity];
  const IconComp =
    icon === 'lock'
      ? Lock
      : icon === 'alert'
        ? AlertTriangle
        : icon === 'offline'
          ? WifiOff
          : icon === 'check'
            ? ShieldCheck
            : ShieldAlert;

  return (
    <div
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-snug ${styles.surface}`}
    >
      <IconComp className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0">
        {title && <span className="font-bold mr-1">{title} :</span>}
        <span className="font-medium">{message}</span>
      </div>
    </div>
  );
}

function StepperTrack({
  steps,
  compact = false,
}: {
  steps: StepMilestone[];
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5">
        {steps.map((step, idx) => {
          const isDone = step.status === 'done';
          const isCurrent = step.status === 'current';
          const isAlert = step.status === 'alert';
          return (
            <div key={step.id} className="flex items-center gap-1 shrink-0">
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-black border ${
                  isDone
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : isAlert
                      ? 'bg-rose-600 text-white border-rose-600'
                      : isCurrent
                        ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C] dark:border-[#C58B39]'
                        : 'bg-white dark:bg-slate-900 text-slate-400 border-slate-300 dark:border-slate-700'
                }`}
              >
                {isDone ? <Check className="h-2.5 w-2.5" /> : idx + 1}
              </span>
              <span
                className={`text-[10px] font-semibold whitespace-nowrap ${
                  isDone
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : isAlert
                      ? 'text-rose-700 dark:text-rose-400 font-bold'
                      : isCurrent
                        ? 'text-[#0B192C] dark:text-[#E5B46A] font-bold'
                        : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {step.shortLabel}
              </span>
              {idx < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`h-0.5 w-3 sm:w-4 rounded-full ${
                    isDone ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-700'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
      {steps.map((step, idx) => {
        const isDone = step.status === 'done';
        const isCurrent = step.status === 'current';
        const isAlert = step.status === 'alert';
        return (
          <div
            key={step.id}
            className={`rounded-lg border p-2 transition ${
              isDone
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30'
                : isAlert
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40'
                  : isCurrent
                    ? 'border-[#C58B39]/60 bg-[#0B192C]/[0.04] dark:bg-[#C58B39]/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black border ${
                  isDone
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : isAlert
                      ? 'bg-rose-600 text-white border-rose-600'
                      : isCurrent
                        ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C] dark:border-[#C58B39]'
                        : 'bg-white dark:bg-slate-900 text-slate-400 border-slate-300 dark:border-slate-700'
                }`}
              >
                {isDone ? <Check className="h-3 w-3" /> : idx + 1}
              </span>
              <span
                className={`text-[11px] font-bold leading-tight ${
                  isDone
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : isAlert
                      ? 'text-rose-800 dark:text-rose-300'
                      : isCurrent
                        ? 'text-[#0B192C] dark:text-[#F3D19C]'
                        : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {step.label}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-1 min-w-0 text-[10px] text-slate-600 dark:text-slate-300">
              {step.actorName ? (
                <>
                  <ActorBadge
                    uid={step.actorUid}
                    name={step.actorName}
                    size="xxs"
                    maxNameLength={14}
                    className="min-w-0 flex-1"
                  />
                  {step.metaNote && (
                    <span className="shrink-0 font-mono text-[9px] text-slate-400">
                      · {step.metaNote}
                    </span>
                  )}
                </>
              ) : (
                <span className="truncate text-slate-500 dark:text-slate-400">
                  {isCurrent ? 'Étape en cours' : 'En attente'}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function OperationWorkflowStepper({
  operation,
  currentUser,
  compact = false,
}: {
  operation: Operation;
  currentUser?: AppUser | null;
  compact?: boolean;
}) {
  const evaluation = evaluateOperationControlState(operation, currentUser);

  if (compact) {
    return (
      <div className="mt-1.5 space-y-1">
        <StepperTrack steps={evaluation.steps} compact />
        {(evaluation.nextActorLabel || evaluation.offlinePending || evaluation.disputeOrVarianceAlert) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px]">
            {evaluation.disputeOrVarianceAlert ? (
              <span className="font-bold text-rose-700 dark:text-rose-400">
                {evaluation.disputeOrVarianceAlert}
              </span>
            ) : evaluation.nextActorLabel ? (
              <span
                className={
                  evaluation.fourEyesBlockedForValidation
                    ? 'font-bold text-amber-700 dark:text-amber-400'
                    : 'font-semibold text-slate-600 dark:text-slate-300'
                }
              >
                Prochaine action : {evaluation.nextActorLabel}
              </span>
            ) : null}
            {evaluation.offlinePending && (
              <span className="font-bold text-amber-700 dark:text-amber-400">
                · Synchro hors-ligne en attente
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Circuit de contrôle interne (5 jalons)
        </span>
        {evaluation.exceedsDualThreshold && (
          <span
            className={`rounded px-2 py-0.5 text-[10px] font-bold border ${CONTROL_SEVERITY_STYLES.institutional.badge}`}
          >
            Seuil double contrôle 4 yeux actif
          </span>
        )}
      </div>

      <StepperTrack steps={evaluation.steps} />

      {evaluation.disputeOrVarianceAlert && (
        <ControlNoticeBanner
          severity="rose"
          title="Blocage / Alerte"
          message={evaluation.disputeOrVarianceAlert}
          icon="alert"
        />
      )}

      {evaluation.fourEyesBlockedForValidation && evaluation.fourEyesValidationReason && (
        <ControlNoticeBanner
          severity="amber"
          title="Contrôle 4 yeux"
          message={evaluation.fourEyesValidationReason}
          icon="lock"
        />
      )}

      {!evaluation.fourEyesBlockedForValidation &&
        evaluation.proofRequiredForValidation &&
        evaluation.proofValidationReason && (
          <ControlNoticeBanner
            severity="amber"
            title="Justificatif requis"
            message={evaluation.proofValidationReason}
            icon="alert"
          />
        )}

      {evaluation.offlinePending && (
        <ControlNoticeBanner
          severity="amber"
          title="Hors-ligne"
          message="Opération enregistrée localement en attente de synchronisation serveur."
          icon="offline"
        />
      )}

      {evaluation.nextActorLabel && !evaluation.disputeOrVarianceAlert && (
        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
          <span className="text-[#0B192C] dark:text-[#E5B46A] font-bold">Prochaine étape : </span>
          {evaluation.nextActorLabel}
        </p>
      )}
    </div>
  );
}

export function CashSessionStepper({
  session,
  currentUser,
}: {
  session: LocalCashSession;
  currentUser?: AppUser | null;
}) {
  const evaluation = evaluateCashSessionControlState(session, currentUser);

  return (
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {evaluation.steps.map((step, idx) => {
          const isDone = step.status === 'done';
          const isCurrent = step.status === 'current';
          const isAlert = step.status === 'alert';
          return (
            <div
              key={step.id}
              className={`rounded-lg border px-2.5 py-1.5 ${
                isDone
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : isAlert
                    ? 'border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40'
                    : isCurrent
                      ? 'border-[#C58B39]/60 bg-[#0B192C]/[0.04] dark:bg-[#C58B39]/10'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/40'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-black border ${
                    isDone
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : isAlert
                        ? 'bg-rose-600 text-white border-rose-600'
                        : isCurrent
                          ? 'bg-[#0B192C] text-white border-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C] dark:border-[#C58B39]'
                          : 'bg-white dark:bg-slate-900 text-slate-400 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {isDone ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                </span>
                <span
                  className={`text-[11px] font-bold truncate ${
                    isDone
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : isAlert
                        ? 'text-rose-800 dark:text-rose-300'
                        : isCurrent
                          ? 'text-[#0B192C] dark:text-[#F3D19C]'
                          : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {step.label}
                </span>
              </div>
              <div className="mt-0.5 flex items-center min-w-0 text-[10px] text-slate-600 dark:text-slate-300">
                {step.actorName ? (
                  <ActorBadge
                    uid={step.actorUid}
                    name={step.actorName}
                    size="xxs"
                    maxNameLength={14}
                    className="min-w-0"
                  />
                ) : (
                  <span className="truncate text-slate-500 dark:text-slate-400">
                    {isCurrent ? 'En attente d’action' : '—'}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {evaluation.fourEyesBlocked && evaluation.fourEyesReason && (
        <ControlNoticeBanner
          severity="amber"
          title="Règle 4 yeux"
          message={evaluation.fourEyesReason}
          icon="lock"
        />
      )}

      {evaluation.hasVariance && session.status !== 'validee' && (
        <ControlNoticeBanner
          severity="rose"
          title="Écart de caisse détecté"
          message="Un écart entre le solde théorique et le comptage physique requiert un contrôle contradictoire avant scellement."
          icon="alert"
        />
      )}

      {evaluation.offlinePending && (
        <ControlNoticeBanner
          severity="amber"
          title="Synchro en attente"
          message="Session modifiée localement en attente de synchronisation serveur."
          icon="offline"
        />
      )}

      {evaluation.nextActorLabel && !evaluation.fourEyesBlocked && (
        <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          <span className="font-bold text-[#0B192C] dark:text-[#E5B46A]">Prochain intervenant : </span>
          {evaluation.nextActorLabel}
        </p>
      )}
    </div>
  );
}

export function BordereauStepper({ bordereau }: { bordereau: Bordereau }) {
  const evaluation = evaluateBordereauControlState(bordereau);
  return (
    <div className="space-y-1 mt-1.5">
      <StepperTrack steps={evaluation.steps} compact />
      {(evaluation.nextActorLabel || evaluation.offlinePending) && (
        <div className="flex flex-wrap items-center gap-x-2 text-[10px]">
          {evaluation.nextActorLabel && (
            <span className="font-semibold text-amber-800 dark:text-amber-300">
              Prochaine action : {evaluation.nextActorLabel}
            </span>
          )}
          {evaluation.offlinePending && (
            <span className="font-bold text-amber-700 dark:text-amber-400">
              · Synchro hors-ligne en attente
            </span>
          )}
        </div>
      )}
    </div>
  );
}
