import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { recordAuditLog } from '../../../services/AuditService';
import {
  getCachedSecurityPolicy,
  loadSecurityPolicy,
  saveSecurityPolicy,
} from '../../../services/SecurityPolicyService';
import {
  CheckboxOtherOption,
  RadioGroupWithOther,
} from '../../../components/common/FormChoiceControls';
import { appendCustomPrecision } from '../../../utils/customFormChoices';

interface SystemSecurityModuleProps {
  onClose?: () => void;
}

export default function SystemSecurityModule({ onClose }: SystemSecurityModuleProps) {
  const { user } = useAuth();
  const initialPolicy = getCachedSecurityPolicy();
  const [forceReauth, setForceReauth] = useState(initialPolicy.forceReauth);
  const [twoFactorEnforced, setTwoFactorEnforced] = useState(initialPolicy.twoFactorEnforced);
  const [sessionTimeoutMin, setSessionTimeoutMin] = useState(initialPolicy.sessionTimeoutMin);
  const [lastForcedAt, setLastForcedAt] = useState<number | null>(initialPolicy.forceReauthIssuedAt);
  const [customTimeoutActive, setCustomTimeoutActive] = useState(
    ![15, 30, 60, 120].includes(initialPolicy.sessionTimeoutMin)
  );
  const [customTimeoutValue, setCustomTimeoutValue] = useState(
    String(initialPolicy.sessionTimeoutMin)
  );
  const [customDirectiveActive, setCustomDirectiveActive] = useState(false);
  const [customDirectiveText, setCustomDirectiveText] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    loadSecurityPolicy()
      .then((policy) => {
        if (!isMounted) return;
        setForceReauth(policy.forceReauth);
        setTwoFactorEnforced(policy.twoFactorEnforced);
        setSessionTimeoutMin(policy.sessionTimeoutMin);
        setLastForcedAt(policy.forceReauthIssuedAt);
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, []);

  const securityScore =
    85 + (twoFactorEnforced ? 10 : 0) + (sessionTimeoutMin <= 30 ? 5 : 0);

  const handleApplySecurityPolicy = async () => {
    setSaving(true);
    try {
      const parsedTimeout = customTimeoutActive
        ? Math.min(480, Math.max(5, Number(customTimeoutValue) || sessionTimeoutMin))
        : sessionTimeoutMin;
      const saved = await saveSecurityPolicy({
        forceReauth,
        twoFactorEnforced,
        sessionTimeoutMin: parsedTimeout,
        actorUid: user?.uid,
      });
      setForceReauth(saved.forceReauth);
      setTwoFactorEnforced(saved.twoFactorEnforced);
      setSessionTimeoutMin(saved.sessionTimeoutMin);
      setLastForcedAt(saved.forceReauthIssuedAt);

      const baseDetails = `Timeout session: ${saved.sessionTimeoutMin}min, Double vérification: ${saved.twoFactorEnforced ? 'Oui' : 'Non'}, Reconnexion forcée: ${saved.forceReauth ? 'Oui' : 'Non'}.`;
      const finalDetails = customDirectiveActive
        ? appendCustomPrecision(baseDetails, 'Directive personnalisée', customDirectiveText)
        : baseDetails;

      await recordAuditLog({
        action: 'Mise à jour politique de sécurité globale',
        category: 'security',
        severity: 'critical',
        details: finalDetails,
        actorName: user?.displayName || 'Administrateur Système',
        actorRole: user?.role || 'administrateur_systeme',
        actorUid: user?.uid,
      });
      setFeedback('Politique de sécurité mise à jour et appliquée activement aux sessions.');
      setTimeout(() => setFeedback(null), 3500);
    } catch {
      setFeedback('Erreur lors de l enregistrement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-800 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">Sécurité Globale & Habilitations</h1>
                <span className="rounded-md bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-800 dark:text-emerald-300">
                  Niveau Élevé ({securityScore}/100)
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Paramètres d'authentification stricte, expiration des sessions et politique des accès.
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              aria-label="Fermer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {feedback && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 p-2.5 text-xs text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <p>{feedback}</p>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Protection des sessions</p>
            <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">Déconnexion automatique</p>
            <p className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">Actif après {sessionTimeoutMin} minutes d'inactivité.</p>
          </div>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Intégrité des opérations</p>
            <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
              {twoFactorEnforced ? 'Double vérification exigée' : 'Empreinte locale vérifiée'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {lastForcedAt
                ? `Dernière révocation globale : ${new Date(lastForcedAt).toLocaleString('fr-FR')}`
                : 'Stockage local sécurisé avec contrôle d intégrité.'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Contrôle des rôles</p>
            <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">Cloisonnement strict</p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">6 rôles hiérarchiques distincts.</p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
            <Lock className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Directives d'accès & Authentification</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Mesures coercitives pour la sécurité des fonds et données Ets AMANI</p>
          </div>
        </div>

        <div className="space-y-3">
          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Double facteur obligatoire (2FA / OTP)</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Impose une vérification renforcée (empreinte / capteur matériel ou contrôle session strict) pour les opérations critiques.
              </p>
            </div>
            <input
              type="checkbox"
              checked={twoFactorEnforced}
              onChange={(e) => setTwoFactorEnforced(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-slate-900 focus:ring-slate-900"
            />
          </label>

          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Forcer la reconnexion de tous les utilisateurs</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Invalide les sessions actives antérieures lors du prochain contrôle automatique.
                {lastForcedAt && ` (Dernier ordre : ${new Date(lastForcedAt).toLocaleString('fr-FR')})`}
              </p>
            </div>
            <input
              type="checkbox"
              checked={forceReauth}
              onChange={(e) => setForceReauth(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-slate-900 focus:ring-slate-900"
            />
          </label>

          <CheckboxOtherOption
            checked={customDirectiveActive}
            onToggle={setCustomDirectiveActive}
            customValue={customDirectiveText}
            onCustomValueChange={setCustomDirectiveText}
            label="Autre (+) directive de sécurité complémentaire"
            description="Activez pour consigner une règle de contrôle ou restriction spécifique au journal d'audit."
            placeholder="Ex: Restriction IP agence centrale, double contrôle virements > 5000 USD..."
          />

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
            <RadioGroupWithOther
              name="session-timeout-preset"
              label="Durée maximale de la session inactive (minutes)"
              helperText="Choisissez un délai prédéfini ou activez Autre (+) pour fixer un nombre exact de minutes (5 à 480)."
              value={String(sessionTimeoutMin)}
              options={[
                { value: '15', label: '15 min (Strict)', description: 'Idéal aux guichets' },
                { value: '30', label: '30 min (Standard)', description: 'Équilibre sécurité' },
                { value: '60', label: '60 min', description: 'Postes supervision' },
                { value: '120', label: '120 min', description: 'Sessions étendues' },
              ]}
              onChange={(val) => {
                const n = Number(val);
                if (!Number.isNaN(n) && n > 0) setSessionTimeoutMin(n);
              }}
              mode="free"
              customActive={customTimeoutActive}
              onCustomActiveChange={setCustomTimeoutActive}
              customValue={customTimeoutValue}
              onCustomValueChange={(val) => {
                setCustomTimeoutValue(val);
                const parsed = Number(val);
                if (!Number.isNaN(parsed) && parsed >= 5 && parsed <= 480) {
                  setSessionTimeoutMin(parsed);
                }
              }}
              otherLabel="Autre (+)"
              otherPlaceholder="Durée en minutes (ex: 45, 90, 240)..."
              columnsClassName="grid grid-cols-2 sm:grid-cols-3 gap-2"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={handleApplySecurityPolicy}
            disabled={saving}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-50"
          >
            <Shield className="h-3.5 w-3.5" />
            Appliquer les directives de sécurité
          </button>
        </div>
      </div>
    </div>
  );
}
