import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getAllLocalAgencies } from '../../services/AgencyDatabaseService';
import { getExchangeRateStatus } from '../../services/ExchangeCalculationService';
import {
  canManageExchangeRates,
  listExchangePolicies,
  listExchangeRates,
  publishExchangeRate,
  resolveApplicableExchangeRate,
  saveExchangePolicy,
  toggleExchangeRateActive,
  updateExchangeRate,
} from '../../services/ExchangeRateService';
import type { AppUser } from '../../types/auth';
import {
  COMMISSION_CHARGE_MODE_LABELS,
  DEFAULT_BUY_SELL_COMMISSION_RATES,
  DEFAULT_VIRTUAL_EXCHANGE_COMMISSION_RATES,
  EXCHANGE_MECHANISM_LABELS,
  EXCHANGE_RELATION_LABELS,
  type CommissionChargeMode,
  type ExchangeCommissionPolicy,
  type ExchangeCurrency,
  type ExchangeMechanismType,
  type ExchangeRateRecord,
  type ExchangeRateScope,
  type ExchangeRelationType,
} from '../../types/exchange';

interface ExchangeRatesPanelProps {
  user: AppUser | null;
  compact?: boolean;
  onRateChanged?: () => void;
}

const STATUS_BADGE: Record<
  'actif' | 'inactif' | 'planifie' | 'expire',
  { label: string; className: string }
> = {
  actif: {
    label: 'Actif',
    className:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
  planifie: {
    label: 'Planifié',
    className:
      'bg-[#0B192C]/10 text-[#0B192C] border-[#0B192C]/20 dark:bg-[#C58B39]/15 dark:text-[#E5B46A] dark:border-[#C58B39]/40',
  },
  expire: {
    label: 'Expiré',
    className:
      'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  },
  inactif: {
    label: 'Inactif',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
  },
};

function toDateTimeLocal(ms: number | null | undefined): string {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ExchangeRatesPanel({
  user,
  compact = false,
  onRateChanged,
}: ExchangeRatesPanelProps) {
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const notify = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice((prev) => (prev?.text === text ? null : prev)), 5000);
  }, []);
  const canManage = canManageExchangeRates(user);
  const [rates, setRates] = useState<ExchangeRateRecord[]>([]);
  const [policies, setPolicies] = useState<ExchangeCommissionPolicy[]>([]);
  const [activeRate, setActiveRate] = useState<ExchangeRateRecord | null>(null);
  const [agencies, setAgencies] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [loading, setLoading] = useState(true);

  const [showRateForm, setShowRateForm] = useState(false);
  const [editingRate, setEditingRate] = useState<ExchangeRateRecord | null>(null);
  const [showPolicyForm, setShowPolicyForm] = useState(false);
  const [historyRate, setHistoryRate] = useState<ExchangeRateRecord | null>(null);
  const [busy, setBusy] = useState(false);

  // Formulaire taux
  const [scope, setScope] = useState<ExchangeRateScope>('global');
  const [agencyId, setAgencyId] = useState('');
  const [purchaseRate, setPurchaseRate] = useState('');
  const [sellingRate, setSellingRate] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(toDateTimeLocal(Date.now()));
  const [effectiveUntil, setEffectiveUntil] = useState('');
  const [rateNote, setRateNote] = useState('');
  const [rateReason, setRateReason] = useState('');
  const [publishBroadcast, setPublishBroadcast] = useState(true);

  // Formulaire politique commissions / marges
  const [polScope, setPolScope] = useState<ExchangeRateScope>('global');
  const [polAgencyId, setPolAgencyId] = useState('');
  const [polType, setPolType] = useState<ExchangeMechanismType>('change_virtuel');
  const [polRelation, setPolRelation] = useState<ExchangeRelationType | 'tous'>('tous');
  const [polCurrency, setPolCurrency] = useState<ExchangeCurrency | 'tous'>('tous');
  const [polAllowedRates, setPolAllowedRates] = useState('0, 1.3, 1.5, 2');
  const [polDefaultRate, setPolDefaultRate] = useState('1.5');
  const [polMaxRate, setPolMaxRate] = useState('4');
  const [polAllowZero, setPolAllowZero] = useState(true);
  const [polAllowCustom, setPolAllowCustom] = useState(false);
  const [polChargeMode, setPolChargeMode] = useState<CommissionChargeMode>('deduit_du_montant');
  const [polMinMargin, setPolMinMargin] = useState('0');
  const [polMaxMargin, setPolMaxMargin] = useState('');
  const [polAllowNegMargin, setPolAllowNegMargin] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [allRates, resolved, localAgencies, allPolicies] = await Promise.all([
        listExchangeRates({
          agencyId: canManage ? null : user?.agencyId || null,
          includeInactive: canManage,
        }),
        resolveApplicableExchangeRate(user?.agencyId || null),
        getAllLocalAgencies().catch(() => []),
        canManage ? listExchangePolicies().catch(() => []) : Promise.resolve([]),
      ]);
      setRates(allRates);
      setActiveRate(resolved);
      setPolicies(allPolicies);
      setAgencies(
        localAgencies
          .filter((a) => a.status === 'active')
          .map((a) => ({ id: a.id, name: a.name, code: a.code })),
      );
    } finally {
      setLoading(false);
    }
  }, [canManage, user?.agencyId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openNewRateForm = () => {
    setEditingRate(null);
    setScope('global');
    setAgencyId('');
    setPurchaseRate('');
    setSellingRate('');
    setEffectiveFrom(toDateTimeLocal(Date.now()));
    setEffectiveUntil('');
    setRateNote('');
    setRateReason('');
    setPublishBroadcast(true);
    setShowRateForm(true);
  };

  const openEditRateForm = (rate: ExchangeRateRecord) => {
    setEditingRate(rate);
    setScope(rate.scope);
    setAgencyId(rate.agencyId || '');
    setPurchaseRate(String(rate.purchaseRate));
    setSellingRate(String(rate.sellingRate));
    setEffectiveFrom(toDateTimeLocal(rate.effectiveFrom));
    setEffectiveUntil(toDateTimeLocal(rate.effectiveUntil));
    setRateNote(rate.note || '');
    setRateReason('');
    setPublishBroadcast(true);
    setShowRateForm(true);
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    try {
      const pRate = Number(purchaseRate);
      const sRate = Number(sellingRate);
      const fromMs = effectiveFrom ? new Date(effectiveFrom).getTime() : Date.now();
      const untilMs = effectiveUntil ? new Date(effectiveUntil).getTime() : null;
      const selectedAgency = agencies.find((a) => a.id === agencyId);

      if (editingRate) {
        await updateExchangeRate(
          editingRate.id,
          {
            purchaseRate: pRate,
            sellingRate: sRate,
            effectiveFrom: fromMs,
            effectiveUntil: untilMs,
            note: rateNote,
            reason: rateReason || 'Mise à jour du taux officiel par la Direction Générale',
            publishInAnnonces: publishBroadcast,
          },
          user,
        );
        notify('success', 'Taux officiel mis à jour. Les opérations passées conservent leur taux figé.');
      } else {
        await publishExchangeRate(
          {
            scope,
            agencyId: scope === 'agence' ? agencyId : null,
            agencyName: scope === 'agence' ? selectedAgency?.name || agencyId : null,
            purchaseRate: pRate,
            sellingRate: sRate,
            effectiveFrom: fromMs,
            effectiveUntil: untilMs,
            note: rateNote,
            publishInAnnonces: publishBroadcast,
          },
          user,
        );
        notify('success', 'Nouveau taux officiel publié et diffusé dans les Annonces.');
      }

      setShowRateForm(false);
      await loadAll();
      onRateChanged?.();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erreur lors de l’enregistrement du taux.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRate = async (rate: ExchangeRateRecord) => {
    if (!user) return;
    setBusy(true);
    try {
      await toggleExchangeRateActive(rate.id, !rate.isActive, user);
      notify('success', rate.isActive ? 'Taux désactivé.' : 'Taux réactivé.');
      await loadAll();
      onRateChanged?.();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    try {
      const parsedRates = polAllowedRates
        .split(/[;, ]+/)
        .map((s) => Number(s.replace(',', '.')))
        .filter((n) => Number.isFinite(n) && n >= 0);
      const selectedAgency = agencies.find((a) => a.id === polAgencyId);

      await saveExchangePolicy(
        {
          scope: polScope,
          agencyId: polScope === 'agence' ? polAgencyId : null,
          agencyName: polScope === 'agence' ? selectedAgency?.name || polAgencyId : null,
          operationType: polType,
          relationType: polRelation,
          sourceNetwork: 'tous',
          destinationNetwork: 'tous',
          currency: polCurrency,
          allowedRates:
            parsedRates.length > 0
              ? parsedRates
              : polType === 'change_virtuel'
                ? [...DEFAULT_VIRTUAL_EXCHANGE_COMMISSION_RATES]
                : [...DEFAULT_BUY_SELL_COMMISSION_RATES],
          defaultRate: Number(polDefaultRate),
          maxRate: Number(polMaxRate),
          allowZeroCommission: polAllowZero,
          allowCustomRate: polAllowCustom,
          defaultChargeMode: polChargeMode,
          minMarginCdf: Number(polMinMargin || 0),
          maxMarginCdf: polMaxMargin.trim() ? Number(polMaxMargin) : null,
          allowNegativeMargin: polAllowNegMargin,
        },
        user,
      );
      notify('success', 'Politique de commissions & marges DG enregistrée.');
      setShowPolicyForm(false);
      await loadAll();
      onRateChanged?.();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erreur lors de la sauvegarde de la politique.');
    } finally {
      setBusy(false);
    }
  };

  const unitMarginPreview =
    purchaseRate && sellingRate && Number(purchaseRate) > 0 && Number(sellingRate) > 0
      ? Number(sellingRate) - Number(purchaseRate)
      : null;

  return (
    <div className="rounded-xl border border-[#0B192C]/15 dark:border-[#C58B39]/30 bg-white dark:bg-slate-900 p-4 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0B192C] text-[#C58B39] dark:bg-[#C58B39] dark:text-[#0B192C]">
            <TrendingUp className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-black text-slate-900 dark:text-white tracking-tight">
              TAUX DE CHANGE — ETS AMANI
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Taux officiels publiés par la Direction Générale (achat &amp; vente USD ↔ CDF)
            </p>
          </div>
        </div>

        {canManage && !compact && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowPolicyForm((v) => !v)}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Politiques % &amp; marges
            </button>
            <button
              type="button"
              onClick={openNewRateForm}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-1.5 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Publier un taux
            </button>
          </div>
        )}
      </div>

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

      {/* Taux applicable actif */}
      {loading ? (
        <div className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
      ) : activeRate ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Taux d'achat (Ets AMANI achète USD)
            </p>
            <p className="text-base font-black text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
              1 USD = {activeRate.purchaseRate.toLocaleString('fr-FR')} CDF
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#0B192C] dark:text-[#E5B46A]">
              Taux de vente (Ets AMANI vend USD)
            </p>
            <p className="text-base font-black text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
              1 USD = {activeRate.sellingRate.toLocaleString('fr-FR')} CDF
            </p>
          </div>
          <div className="flex flex-col justify-between text-[11px] text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 px-1.5 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Actif · {activeRate.scope === 'agence' ? activeRate.agencyName || 'Agence' : 'Général'}
              </span>
              <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                Écart : {(activeRate.sellingRate - activeRate.purchaseRate).toLocaleString('fr-FR')} CDF/USD
              </span>
            </div>
            <p className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400 mt-1">
              <Clock className="h-3 w-3" />
              Depuis le {new Date(activeRate.effectiveFrom).toLocaleString('fr-FR')}
              {activeRate.effectiveUntil
                ? ` · jusqu'au ${new Date(activeRate.effectiveUntil).toLocaleString('fr-FR')}`
                : ' · sans date de fin'}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-bold">Aucun taux de change actif configuré</p>
            <p className="text-[11px] opacity-90">
              {canManage
                ? 'Publiez un taux d’achat et un taux de vente USD/CDF pour autoriser les conversions et opérations de change.'
                : 'La Direction Générale n’a pas encore publié de taux USD/CDF actif pour votre agence. Les validations de conversion sont bloquées par sécurité.'}
            </p>
          </div>
        </div>
      )}

      {/* Formulaire publication / mise à jour taux DG */}
      {showRateForm && canManage && (
        <form
          onSubmit={handleSaveRate}
          className="rounded-xl border border-[#0B192C]/20 dark:border-[#C58B39]/40 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h5 className="text-xs font-black text-slate-900 dark:text-white">
              {editingRate ? `Modifier le taux officiel (v${editingRate.version + 1})` : 'Publier un taux officiel USD / CDF'}
            </h5>
            <button
              type="button"
              onClick={() => setShowRateForm(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Portée *</label>
              <select
                value={scope}
                disabled={Boolean(editingRate)}
                onChange={(e) => setScope(e.target.value as ExchangeRateScope)}
                className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-900 dark:text-white"
              >
                <option value="global">Taux général (Toutes agences)</option>
                <option value="agence">Agence spécifique</option>
              </select>
            </div>
            {scope === 'agence' && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Agence *</label>
                <select
                  required
                  disabled={Boolean(editingRate)}
                  value={agencyId}
                  onChange={(e) => setAgencyId(e.target.value)}
                  className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-900 dark:text-white"
                >
                  <option value="">Sélectionner...</option>
                  {agencies.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.code})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Taux d'achat (CDF / 1 USD) *
              </label>
              <input
                type="number"
                required
                min={1}
                step="any"
                value={purchaseRate}
                onChange={(e) => setPurchaseRate(e.target.value)}
                placeholder="Ex: 2350"
                className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Taux de vente (CDF / 1 USD) *
              </label>
              <input
                type="number"
                required
                min={1}
                step="any"
                value={sellingRate}
                onChange={(e) => setSellingRate(e.target.value)}
                placeholder="Ex: 2400"
                className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {unitMarginPreview !== null && (
            <p
              className={`text-[11px] font-bold font-mono tabular-nums ${
                unitMarginPreview < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              Marge commerciale indicative : {unitMarginPreview.toLocaleString('fr-FR')} CDF / USD{' '}
              {unitMarginPreview < 0 ? '(PERTE COMMERCIALE !)' : '(bénéfice brut)'}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Valable à partir du *
              </label>
              <input
                type="datetime-local"
                required
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Valable jusqu'au (optionnel)
              </label>
              <input
                type="datetime-local"
                value={effectiveUntil}
                onChange={(e) => setEffectiveUntil(e.target.value)}
                className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <input
              type="text"
              value={rateNote}
              onChange={(e) => setRateNote(e.target.value)}
              placeholder="Note officielle (affichée dans les Annonces)"
              className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-900 dark:text-white"
            />
            {editingRate && (
              <input
                type="text"
                value={rateReason}
                onChange={(e) => setRateReason(e.target.value)}
                placeholder="Motif de la révision (historique)"
                className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-slate-900 dark:text-white"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={publishBroadcast}
                onChange={(e) => setPublishBroadcast(e.target.checked)}
                className="h-4 w-4 accent-[#0B192C]"
              />
              Publier automatiquement dans les Annonces officielles
            </label>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] sm:min-h-[36px] rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-1.5 text-xs font-bold text-white dark:text-[#0B192C] disabled:opacity-60"
            >
              {busy ? 'Enregistrement...' : editingRate ? 'Enregistrer la nouvelle version' : 'Publier le taux officiel'}
            </button>
          </div>
        </form>
      )}

      {/* Formulaire politique commissions & marges DG */}
      {showPolicyForm && canManage && (
        <form
          onSubmit={handleSavePolicy}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h5 className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#0B192C] dark:text-[#C58B39]" />
              Configuration DG : Commissions (%) &amp; Bornes de Marge (CDF/USD)
            </h5>
            <button type="button" onClick={() => setShowPolicyForm(false)} className="text-slate-400">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={polScope}
              onChange={(e) => setPolScope(e.target.value as ExchangeRateScope)}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
            >
              <option value="global">Global (Toutes agences)</option>
              <option value="agence">Agence spécifique</option>
            </select>
            {polScope === 'agence' && (
              <select
                required
                value={polAgencyId}
                onChange={(e) => setPolAgencyId(e.target.value)}
                className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
              >
                <option value="">Agence...</option>
                {agencies.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            )}
            <select
              value={polType}
              onChange={(e) => setPolType(e.target.value as ExchangeMechanismType)}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
            >
              {Object.entries(EXCHANGE_MECHANISM_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v.shortLabel}</option>
              ))}
            </select>
            <select
              value={polRelation}
              onChange={(e) => setPolRelation(e.target.value as ExchangeRelationType | 'tous')}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
            >
              <option value="tous">Agent-Client &amp; Agent-Agent</option>
              <option value="agent_client">{EXCHANGE_RELATION_LABELS.agent_client}</option>
              <option value="agent_agent">{EXCHANGE_RELATION_LABELS.agent_agent}</option>
            </select>
            <select
              value={polCurrency}
              onChange={(e) => setPolCurrency(e.target.value as ExchangeCurrency | 'tous')}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
            >
              <option value="tous">Toutes devises (USD &amp; CDF)</option>
              <option value="USD">USD uniquement</option>
              <option value="CDF">CDF uniquement</option>
            </select>
            <select
              value={polChargeMode}
              onChange={(e) => setPolChargeMode(e.target.value as CommissionChargeMode)}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
            >
              <option value="deduit_du_montant">{COMMISSION_CHARGE_MODE_LABELS.deduit_du_montant}</option>
              <option value="ajoute_a_payer">{COMMISSION_CHARGE_MODE_LABELS.ajoute_a_payer}</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-0.5">Taux autorisés (%)</label>
              <input
                type="text"
                value={polAllowedRates}
                onChange={(e) => setPolAllowedRates(e.target.value)}
                placeholder="0, 1.3, 1.5, 2"
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-0.5">Défaut (%)</label>
              <input
                type="number"
                step="0.1"
                min={0}
                value={polDefaultRate}
                onChange={(e) => setPolDefaultRate(e.target.value)}
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-0.5">Plafond max (%)</label>
              <input
                type="number"
                step="0.1"
                min={0}
                value={polMaxRate}
                onChange={(e) => setPolMaxRate(e.target.value)}
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-0.5">Marge min (CDF/$)</label>
              <input
                type="number"
                step="1"
                value={polMinMargin}
                onChange={(e) => setPolMinMargin(e.target.value)}
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-0.5">Marge max (CDF/$)</label>
              <input
                type="number"
                step="1"
                value={polMaxMargin}
                onChange={(e) => setPolMaxMargin(e.target.value)}
                placeholder="Illimité"
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={polAllowZero} onChange={(e) => setPolAllowZero(e.target.checked)} className="h-4 w-4" />
              Autoriser 0 %
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={polAllowCustom} onChange={(e) => setPolAllowCustom(e.target.checked)} className="h-4 w-4" />
              Autoriser taux personnalisé
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={polAllowNegMargin} onChange={(e) => setPolAllowNegMargin(e.target.checked)} className="h-4 w-4" />
              Autoriser marge négative (perte)
            </label>
            <button
              type="submit"
              disabled={busy}
              className="ml-auto min-h-[40px] sm:min-h-[34px] rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 font-bold text-white dark:text-[#0B192C]"
            >
              Enregistrer la politique
            </button>
          </div>
        </form>
      )}

      {/* Liste / historique des taux publiés */}
      {!compact && rates.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Grille des taux publiés ({rates.length})
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {rates.map((rate) => {
              const status = getExchangeRateStatus(rate);
              const badge = STATUS_BADGE[status];
              return (
                <div
                  key={rate.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {rate.scope === 'agence' ? rate.agencyName || rate.agencyId : 'Général (Toutes agences)'}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${badge.className}`}>
                      {badge.label} · v{rate.version}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3 font-mono tabular-nums text-[11px]">
                    <span>Achat : <strong>{rate.purchaseRate.toLocaleString('fr-FR')} CDF</strong></span>
                    <span>Vente : <strong>{rate.sellingRate.toLocaleString('fr-FR')} CDF</strong></span>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Par {rate.publishedByName} · depuis {new Date(rate.effectiveFrom).toLocaleDateString('fr-FR')}
                    {rate.effectiveUntil ? ` au ${new Date(rate.effectiveUntil).toLocaleDateString('fr-FR')}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setHistoryRate(rate)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <History className="h-3 w-3" />
                      Historique ({rate.history?.length || 1})
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditRateForm(rate)}
                          className="inline-flex items-center gap-1 rounded border border-[#0B192C]/20 dark:border-[#C58B39]/40 px-2 py-1 text-[10px] font-bold text-[#0B192C] dark:text-[#E5B46A]"
                        >
                          <Edit3 className="h-3 w-3" />
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleRate(rate)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[10px] font-bold text-slate-600 dark:text-slate-300"
                        >
                          {rate.isActive ? 'Désactiver' : 'Réactiver'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Résumé des politiques DG */}
      {canManage && !compact && policies.length > 0 && (
        <div className="space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Politiques de commissions &amp; marges actives ({policies.length})
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
            {policies.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <div className="flex justify-between font-bold text-slate-800 dark:text-slate-100">
                  <span>{EXCHANGE_MECHANISM_LABELS[p.operationType]?.shortLabel || p.operationType}</span>
                  <span>{p.scope === 'agence' ? p.agencyName || 'Agence' : 'Global'}</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                  Taux: [{p.allowedRates.join('%, ')}%] · Max {p.maxRate}% · 0%: {p.allowZeroCommission ? 'Oui' : 'Non'} · Perso: {p.allowCustomRate ? 'Oui' : 'Non'}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Historique */}
      {historyRate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-3 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <h5 className="text-sm font-black text-slate-900 dark:text-white">
                Historique des taux — {historyRate.scope === 'agence' ? historyRate.agencyName : 'Général'}
              </h5>
              <button type="button" onClick={() => setHistoryRate(null)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2">
              {(historyRate.history || []).map((entry, idx) => (
                <div key={`${entry.version}-${idx}`} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 text-xs">
                  <div className="flex justify-between font-bold">
                    <span>Version {entry.version}</span>
                    <span className="text-[10px] text-slate-500">{new Date(entry.changedAt).toLocaleString('fr-FR')}</span>
                  </div>
                  <p className="font-mono tabular-nums mt-0.5">
                    Achat : {entry.purchaseRate.toLocaleString('fr-FR')} CDF · Vente : {entry.sellingRate.toLocaleString('fr-FR')} CDF
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Par {entry.changedByName}{entry.reason ? ` — ${entry.reason}` : ''}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
