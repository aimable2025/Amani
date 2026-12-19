import {
  AlertCircle,
  ArrowRight,
  BellRing,
  Check,
  Clock,
  FilePlus2,
  Printer,
  Receipt,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AppUser } from '../../../types/auth';
import {
  CLIENT_ORDER_CATEGORY_LABELS,
  CLIENT_ORDER_STATUS_LABELS,
  CLIENT_ORDER_TRANSACTION_LABELS,
  type ClientOrder,
  type ClientOrderStatus,
} from '../../../types/clientOrder';
import type { Operation } from '../../../types/operation';
import UserAvatar from '../../../components/common/UserAvatar';
import ActorBadge from '../../../components/common/ActorBadge';
import OfficialLogo from '../../../components/common/OfficialLogo';
import ExchangeRatesPanel from '../../../components/exchange/ExchangeRatesPanel';
import { formatCompactUserName } from '../../../utils/userNameFormat';
import type { CommandeSectionId } from './CommandeModule';

interface ExternalClientPortalProps {
  user: AppUser | null;
  variant: 'client' | 'abonne';
  agencyName?: string;
  orders: ClientOrder[];
  operations: Operation[];
  notifPerm: NotificationPermission;
  onEnableNotifications: () => void;
  onOpenCommande: (section: CommandeSectionId, orderId?: string | null) => void;
  onOpenBilletage: () => void;
}

interface TimelineStage {
  key: 'soumise' | 'prise_en_charge' | 'en_cours' | 'finale';
  label: string;
  state: 'done' | 'current' | 'warning' | 'error' | 'pending';
}

interface ReceiptItem {
  id: string;
  kind: 'operation' | 'order';
  reference: string;
  secondaryRef?: string | null;
  title: string;
  subtitle: string;
  agencyName: string;
  amount?: number;
  currency?: 'USD' | 'CDF';
  statusLabel: string;
  statusTone: 'emerald' | 'amber' | 'rose' | 'neutral';
  timestamp: number;
  orderId?: string;
  rawOrder?: ClientOrder;
  rawOperation?: Operation;
}

function buildOrderChronology(status: ClientOrderStatus): {
  stages: TimelineStage[];
  tone: 'emerald' | 'amber' | 'rose' | 'institutional';
  summary: string;
} {
  if (status === 'rejetee') {
    return {
      tone: 'rose',
      summary: 'Demande rejetée — consultez le motif dans le dossier.',
      stages: [
        { key: 'soumise', label: 'Soumise', state: 'done' },
        { key: 'prise_en_charge', label: 'Prise en charge', state: 'done' },
        { key: 'en_cours', label: 'Examen', state: 'done' },
        { key: 'finale', label: 'Rejetée', state: 'error' },
      ],
    };
  }
  if (status === 'en_attente_info') {
    return {
      tone: 'amber',
      summary: "Action requise : l'agence attend une précision de votre part.",
      stages: [
        { key: 'soumise', label: 'Soumise', state: 'done' },
        { key: 'prise_en_charge', label: 'Prise en charge', state: 'done' },
        { key: 'en_cours', label: 'Infos requises', state: 'warning' },
        { key: 'finale', label: 'Traitée', state: 'pending' },
      ],
    };
  }
  if (status === 'soumise') {
    return {
      tone: 'institutional',
      summary: "Transmise à l'agence — en attente de prise en charge.",
      stages: [
        { key: 'soumise', label: 'Soumise', state: 'current' },
        { key: 'prise_en_charge', label: 'Prise en charge', state: 'pending' },
        { key: 'en_cours', label: 'En cours', state: 'pending' },
        { key: 'finale', label: 'Traitée', state: 'pending' },
      ],
    };
  }
  if (status === 'prise_en_charge') {
    return {
      tone: 'institutional',
      summary: 'Dossier pris en charge par un agent de votre agence.',
      stages: [
        { key: 'soumise', label: 'Soumise', state: 'done' },
        { key: 'prise_en_charge', label: 'Prise en charge', state: 'current' },
        { key: 'en_cours', label: 'En cours', state: 'pending' },
        { key: 'finale', label: 'Traitée', state: 'pending' },
      ],
    };
  }
  if (status === 'en_cours') {
    return {
      tone: 'institutional',
      summary: 'Traitement opérationnel en cours au guichet.',
      stages: [
        { key: 'soumise', label: 'Soumise', state: 'done' },
        { key: 'prise_en_charge', label: 'Prise en charge', state: 'done' },
        { key: 'en_cours', label: 'En cours', state: 'current' },
        { key: 'finale', label: 'Traitée', state: 'pending' },
      ],
    };
  }
  return {
    tone: 'emerald',
    summary: status === 'cloturee' ? 'Dossier clôturé et archivé.' : 'Demande traitée avec succès.',
    stages: [
      { key: 'soumise', label: 'Soumise', state: 'done' },
      { key: 'prise_en_charge', label: 'Prise en charge', state: 'done' },
      { key: 'en_cours', label: 'Exécutée', state: 'done' },
      { key: 'finale', label: status === 'cloturee' ? 'Clôturée' : 'Traitée', state: 'done' },
    ],
  };
}

function getToneBadgeClasses(tone: 'emerald' | 'amber' | 'rose' | 'institutional' | 'neutral'): string {
  switch (tone) {
    case 'emerald':
      return 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300';
    case 'amber':
      return 'border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300';
    case 'rose':
      return 'border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300';
    case 'institutional':
      return 'border-[#0B192C]/20 dark:border-[#C58B39]/40 bg-[#0B192C]/5 dark:bg-[#C58B39]/15 text-[#0B192C] dark:text-[#E5B46A]';
    default:
      return 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
  }
}

export default function ExternalClientPortal({
  user,
  variant,
  agencyName,
  orders,
  operations,
  notifPerm,
  onEnableNotifications,
  onOpenCommande,
  onOpenBilletage,
}: ExternalClientPortalProps) {
  const [receiptFilter, setReceiptFilter] = useState<'all' | 'operations' | 'orders'>('all');
  const [receiptSearch, setReceiptSearch] = useState('');
  const [selectedReceipt, setSelectedReceipt] = useState<ReceiptItem | null>(null);

  const isAbonne = variant === 'abonne';
  const roleHeadline = isAbonne ? 'Abonné Privilégié' : 'Client Certifié';
  const agencyLabel = agencyName || user?.agencyId || 'Réseau Ets AMANI';

  // Élément 2 : Demandes en cours (ordre chronologique récent en tête)
  const inProgressOrders = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'traitee' && o.status !== 'cloturee' && o.status !== 'rejetee')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [orders],
  );

  // Élément 3 : Historique unifié des reçus et références (opérations guichet + dossiers finalisés)
  const receiptItems = useMemo<ReceiptItem[]>(() => {
    const opReceipts: ReceiptItem[] = operations.map((op) => {
      const isClosed = op.workflowState === 'cloturee' || op.status === 'termine';
      const isIssue =
        op.workflowState === 'en_litige' || op.status === 'rejete' || op.status === 'annule';
      return {
        id: `op-${op.id || op.operationNumber}`,
        kind: 'operation',
        reference: op.operationNumber,
        secondaryRef: op.bordereauNumber || op.proofReference || op.externalOperatorRef || null,
        title: op.title || 'Opération guichet',
        subtitle: op.serviceCategory
          ? op.serviceCategory.replace(/_/g, ' ')
          : op.type.replace(/_/g, ' '),
        agencyName: op.agencyName || agencyLabel,
        amount: op.amountSent ?? op.amount,
        currency: op.sentCurrency || op.currency || 'USD',
        statusLabel: isIssue
          ? op.workflowState === 'en_litige'
            ? 'Litige ouvert'
            : 'Annulée'
          : isClosed
            ? 'Reçu validé'
            : 'Enregistrée',
        statusTone: isIssue ? 'rose' : isClosed ? 'emerald' : 'neutral',
        timestamp: op.closedAt || op.completedAt || op.createdAt,
        rawOperation: op,
      };
    });

    const orderReceipts: ReceiptItem[] = orders
      .filter((o) => o.status === 'traitee' || o.status === 'cloturee' || o.status === 'rejetee')
      .map((o) => ({
        id: `ord-${o.id}`,
        kind: 'order',
        reference: o.reference,
        secondaryRef: o.transactionReference || o.relatedOrderId || null,
        title: CLIENT_ORDER_CATEGORY_LABELS[o.category],
        subtitle: CLIENT_ORDER_TRANSACTION_LABELS[o.transactionType],
        agencyName: o.agencyName,
        amount: o.amount,
        currency: o.currency || 'USD',
        statusLabel: CLIENT_ORDER_STATUS_LABELS[o.status],
        statusTone: o.status === 'rejetee' ? 'rose' : 'emerald',
        timestamp: o.closedAt || o.resolvedAt || o.updatedAt,
        orderId: o.id,
        rawOrder: o,
      }));

    return [...opReceipts, ...orderReceipts].sort((a, b) => b.timestamp - a.timestamp);
  }, [operations, orders, agencyLabel]);

  const filteredReceipts = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase();
    return receiptItems.filter((item) => {
      if (receiptFilter === 'operations' && item.kind !== 'operation') return false;
      if (receiptFilter === 'orders' && item.kind !== 'order') return false;
      if (!q) return true;
      return (
        item.reference.toLowerCase().includes(q) ||
        (item.secondaryRef || '').toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.agencyName.toLowerCase().includes(q)
      );
    });
  }, [receiptItems, receiptFilter, receiptSearch]);

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* 1. EN-TÊTE ÉPURÉ + BOUTON PRINCIPAL D'ACTION */}
      <section className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-[#0B192C] dark:text-[#C58B39]">
                {roleHeadline}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{agencyLabel}</span>
              {isAbonne && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Traitement prioritaire
                  </span>
                </>
              )}
            </div>
            <div className="flex flex-nowrap items-center gap-2.5 min-w-0 max-w-full">
              <UserAvatar user={user} size="sm" showStatus isOnline className="shrink-0" />
              <h2
                title={user?.displayName || (isAbonne ? 'Abonné' : 'Client')}
                className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white truncate whitespace-nowrap"
              >
                Bienvenue, {formatCompactUserName(user?.displayName, 18, isAbonne ? 'Abonné' : 'Client')}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenCommande('nouvelle_commande')}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B192C] dark:bg-[#C58B39] px-5 py-2.5 text-sm font-bold text-white dark:text-[#0B192C] hover:opacity-95 transition whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="h-4 w-4 shrink-0" />
              <span>Nouvelle commande / Réclamation</span>
            </button>
          </div>
        </div>

        {/* Raccourcis texte discrets sans surcharge visuelle */}
        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <button
              type="button"
              onClick={() => onOpenCommande('reclamation_service')}
              className="font-semibold text-slate-700 dark:text-slate-300 hover:text-[#0B192C] dark:hover:text-[#C58B39] hover:underline whitespace-nowrap"
            >
              Déposer une réclamation
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <button
              type="button"
              onClick={() => onOpenCommande('restitution_argent')}
              className="font-semibold text-slate-700 dark:text-slate-300 hover:text-[#0B192C] dark:hover:text-[#C58B39] hover:underline whitespace-nowrap"
            >
              Demander une restitution
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <button
              type="button"
              onClick={onOpenBilletage}
              className="font-semibold text-slate-700 dark:text-slate-300 hover:text-[#0B192C] dark:hover:text-[#C58B39] hover:underline whitespace-nowrap"
            >
              Calculateur billetage
            </button>
          </div>

          {notifPerm === 'default' && (
            <button
              type="button"
              onClick={onEnableNotifications}
              className="inline-flex items-center gap-1.5 font-semibold text-[#0B192C] dark:text-[#C58B39] hover:underline whitespace-nowrap"
            >
              <BellRing className="h-3.5 w-3.5" />
              <span>Activer les notifications de suivi</span>
            </button>
          )}
        </div>
      </section>

      {/* Taux de change officiels publiés par la Direction Générale */}
      <ExchangeRatesPanel user={user} compact />

      {/* 2. SUIVI CHRONOLOGIQUE SIMPLE DES DEMANDES EN COURS */}
      <section className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Demandes en cours
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Suivi chronologique simple de vos commandes et réclamations actives
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenCommande('mes_demandes')}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#0B192C] dark:text-[#C58B39] hover:underline whitespace-nowrap shrink-0"
          >
            <span>Tout afficher ({orders.length})</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {inProgressOrders.length === 0 ? (
          <div className="py-8 text-center space-y-2.5">
            <Clock className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Aucune demande en cours de traitement
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Lorsque vous soumettez une commande ou une réclamation, sa progression étape par étape apparaît ici.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {inProgressOrders.map((order) => {
              const chrono = buildOrderChronology(order.status);
              return (
                <div key={order.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          {order.reference}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {CLIENT_ORDER_CATEGORY_LABELS[order.category]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{CLIENT_ORDER_TRANSACTION_LABELS[order.transactionType]}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>{order.agencyName}</span>
                        {order.assignedAgentName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <ActorBadge
                              uid={order.assignedAgentId}
                              name={order.assignedAgentName}
                              prefixLabel="Agent :"
                              size="xxs"
                              maxNameLength={16}
                            />
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(order.updatedAt).toLocaleString('fr-FR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {order.amount !== undefined && order.amount > 0 && (
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                          {order.amount.toLocaleString('fr-FR')} {order.currency || 'USD'}
                        </span>
                      )}
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${getToneBadgeClasses(chrono.tone)}`}
                      >
                        {CLIENT_ORDER_STATUS_LABELS[order.status]}
                      </span>
                    </div>
                  </div>

                  {/* Frise chronologique simple en 4 étapes */}
                  <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                    {chrono.stages.map((stage, idx) => {
                      const dotClass =
                        stage.state === 'done'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : stage.state === 'current'
                            ? 'bg-[#0B192C] dark:bg-[#C58B39] text-white dark:text-[#0B192C] border-[#0B192C] dark:border-[#C58B39]'
                            : stage.state === 'warning'
                              ? 'bg-amber-500 text-white border-amber-500'
                              : stage.state === 'error'
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'bg-white dark:bg-slate-900 text-slate-400 border-slate-300 dark:border-slate-700';

                      const lineClass =
                        stage.state === 'done'
                          ? 'bg-emerald-500'
                          : stage.state === 'warning'
                            ? 'bg-amber-400'
                            : 'bg-slate-200 dark:bg-slate-800';

                      return (
                        <div key={stage.key} className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold font-mono ${dotClass}`}
                            >
                              {stage.state === 'done' ? <Check className="h-3 w-3" /> : idx + 1}
                            </span>
                            {idx < chrono.stages.length - 1 && (
                              <span className={`h-0.5 flex-1 rounded-full ${lineClass}`} />
                            )}
                          </div>
                          <p
                            className={`text-[11px] leading-tight truncate ${
                              stage.state === 'pending'
                                ? 'text-slate-400 dark:text-slate-500'
                                : stage.state === 'warning'
                                  ? 'font-bold text-amber-700 dark:text-amber-300'
                                  : 'font-semibold text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {stage.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {order.status === 'en_attente_info' && order.infoRequestedMessage && (
                    <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <p className="min-w-0 flex-1">{order.infoRequestedMessage}</p>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">{chrono.summary}</span>
                    <button
                      type="button"
                      onClick={() => onOpenCommande('mes_demandes', order.id)}
                      className="min-h-[36px] sm:min-h-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <span>{order.status === 'en_attente_info' ? 'Répondre' : 'Ouvrir dossier'}</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. HISTORIQUE DES REÇUS & RÉFÉRENCES */}
      <section className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Historique des reçus &amp; références
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Vos opérations enregistrées, numéros de bordereau et dossiers clôturés
            </p>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start sm:self-auto">
            {(
              [
                { id: 'all', label: 'Tout' },
                { id: 'operations', label: 'Reçus guichet' },
                { id: 'orders', label: 'Demandes traitées' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setReceiptFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap ${
                  receiptFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={receiptSearch}
            onChange={(e) => setReceiptSearch(e.target.value)}
            placeholder="Rechercher par numéro de reçu, référence (OP-..., CMD-...), bordereau ou agence..."
            className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 pl-9 pr-3 text-xs text-slate-900 dark:text-white outline-none focus:border-slate-400"
          />
        </div>

        {filteredReceipts.length === 0 ? (
          <div className="py-8 text-center space-y-1.5">
            <Receipt className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Aucun reçu ou référence dans cette vue
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Vos opérations validées au guichet et demandes finalisées seront archivées ici.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredReceipts.slice(0, 12).map((item) => (
              <div
                key={item.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono text-xs font-bold tabular-nums text-[#0B192C] dark:text-[#E5B46A]">
                      {item.reference}
                    </span>
                    {item.secondaryRef && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          Réf. {item.secondaryRef}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {item.title}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="capitalize">{item.subtitle}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.agencyName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(item.timestamp).toLocaleDateString('fr-FR')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-left sm:text-right">
                    {item.amount !== undefined && item.amount > 0 && (
                      <p className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                        {item.amount.toLocaleString('fr-FR')} {item.currency}
                      </p>
                    )}
                    <span
                      className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${getToneBadgeClasses(item.statusTone)}`}
                    >
                      {item.statusLabel}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedReceipt(item)}
                    className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Receipt className="h-3.5 w-3.5" />
                    <span>Reçu</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal Aperçu & Impression de Reçu Officiel */}
      {selectedReceipt && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedReceipt(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <OfficialLogo size="md" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#C58B39]">
                    Ets AMANI · Reçu &amp; Référence
                  </p>
                  <h4 className="mt-0.5 font-mono text-base font-bold tabular-nums truncate">
                    {selectedReceipt.reference}
                  </h4>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                aria-label="Fermer le reçu"
                className="no-print rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3.5 text-xs">
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-400">Objet</span>
                <span className="font-semibold">{selectedReceipt.title}</span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-400">Statut</span>
                <span className="font-semibold">{selectedReceipt.statusLabel}</span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-400">Agence</span>
                <span className="font-semibold">{selectedReceipt.agencyName}</span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase text-slate-400">Date</span>
                <span className="font-mono font-semibold tabular-nums">
                  {new Date(selectedReceipt.timestamp).toLocaleString('fr-FR')}
                </span>
              </div>
              {selectedReceipt.amount !== undefined && selectedReceipt.amount > 0 && (
                <div>
                  <span className="block text-[10px] font-bold uppercase text-slate-400">Montant</span>
                  <span className="font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {selectedReceipt.amount.toLocaleString('fr-FR')} {selectedReceipt.currency}
                  </span>
                </div>
              )}
              {selectedReceipt.secondaryRef && (
                <div>
                  <span className="block text-[10px] font-bold uppercase text-slate-400">
                    Référence associée
                  </span>
                  <span className="font-mono font-semibold tabular-nums break-all">
                    {selectedReceipt.secondaryRef}
                  </span>
                </div>
              )}
            </div>

            {selectedReceipt.rawOrder?.resolutionNote && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-xs">
                <p className="font-bold text-emerald-900 dark:text-emerald-200">Note de clôture</p>
                <p className="mt-0.5 text-emerald-800 dark:text-emerald-300">
                  {selectedReceipt.rawOrder.resolutionNote}
                </p>
              </div>
            )}

            <div className="no-print flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {selectedReceipt.orderId && (
                <button
                  type="button"
                  onClick={() => {
                    const oid = selectedReceipt.orderId;
                    setSelectedReceipt(null);
                    onOpenCommande('mes_demandes', oid);
                  }}
                  className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Ouvrir le dossier
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Imprimer / PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
