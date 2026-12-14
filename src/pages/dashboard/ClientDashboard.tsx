import { BellRing, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import AppLayout from '../../components/layout/AppLayout';
import WorkspaceNavigationHeader from '../../components/dashboard/WorkspaceNavigationHeader';
import BilletageModule from './components/BilletageModule';
import CommandeModule, { type CommandeSectionId } from './components/CommandeModule';
import ExternalClientPortal from './components/ExternalClientPortal';
import { db } from '../../lib/db';
import { fetchScopedClientOrders } from '../../services/ClientOrderService';
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
  startClientOrderNotificationWatcher,
} from '../../services/LocalNotificationService';
import type { ClientOrder } from '../../types/clientOrder';
import type { Operation } from '../../types/operation';

type ClientView = 'dashboard' | 'commandes' | 'billetage';

export default function ClientDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeView, setActiveView] = useState<ClientView>('dashboard');
  const [commandeSection, setCommandeSection] =
    useState<CommandeSectionId>('mes_demandes');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [orders, setOrders] = useState<ClientOrder[]>([]);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    getNotificationPermissionStatus(),
  );
  const [toastAlert, setToastAlert] = useState<{
    title: string;
    body: string;
    orderId: string;
  } | null>(null);

  const loadClientData = useCallback(async () => {
    if (!user) return;
    try {
      const [allOps, scopedOrders] = await Promise.all([
        db.operations.toArray(),
        fetchScopedClientOrders(user, true),
      ]);

      const mine = allOps
        .filter(
          (op) =>
            op.createdBy === user.uid ||
            op.clientUid === user.uid ||
            (user.phone && op.accountNumber === user.phone) ||
            (user.phoneNumber && op.accountNumber === user.phoneNumber),
        )
        .sort((a, b) => b.createdAt - a.createdAt);

      setOperations(mine);
      setOrders(scopedOrders);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    void loadClientData();
  }, [loadClientData]);

  useEffect(() => {
    if (!user) return;
    const stop = startClientOrderNotificationWatcher(user, (evt) => {
      setToastAlert({
        title: evt.title,
        body: evt.body,
        orderId: evt.order.id,
      });
      void loadClientData();
    });
    return () => stop();
  }, [user, loadClientData]);

  const openCommande = (
    section: CommandeSectionId = 'mes_demandes',
    orderId: string | null = null,
  ) => {
    setCommandeSection(section);
    setSelectedOrderId(orderId);
    setActiveView('commandes');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSidebarNavigate = (item: string) => {
    if (item === 'profile') {
      navigate('/profil');
      return;
    }
    if (item === 'billetage') {
      setActiveView('billetage');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (item === 'commandes' || item === 'orders' || item === 'client-orders') {
      openCommande('mes_demandes');
    } else if (
      item === 'dashboard' ||
      item === 'overview' ||
      item === 'transactions' ||
      item === 'operations'
    ) {
      setActiveView('dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <AppLayout
      title="Espace Client — Ets AMANI"
      subtitle="Commandes, suivi chronologique et historique de vos reçus"
      activeItem={activeView}
      onNavigate={handleSidebarNavigate}
    >
      <div className="space-y-4">
        {activeView !== 'dashboard' && (
          <WorkspaceNavigationHeader
            workspaceTitle="Espace Client"
            activeModuleTitle={
              activeView === 'billetage'
                ? 'Calculateur Billetage & Devises'
                : 'Commandes & Réclamations'
            }
            backLabel="Mon espace"
            onBack={() => {
              setActiveView('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {toastAlert && (
          <div
            role="status"
            className="max-w-5xl mx-auto rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 p-3 flex items-start justify-between gap-3 text-xs text-blue-900 dark:text-blue-100"
          >
            <button
              type="button"
              onClick={() => {
                const oid = toastAlert.orderId;
                setToastAlert(null);
                openCommande('mes_demandes', oid);
              }}
              className="flex items-start gap-2.5 text-left min-w-0 flex-1"
            >
              <BellRing className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold">{toastAlert.title}</p>
                <p className="opacity-90 mt-0.5 truncate">{toastAlert.body}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setToastAlert(null)}
              className="rounded-lg p-1 hover:bg-blue-100 dark:hover:bg-blue-900/50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {activeView === 'billetage' ? (
          <BilletageModule onClose={() => setActiveView('dashboard')} />
        ) : activeView === 'commandes' ? (
          <CommandeModule
            initialSection={commandeSection}
            initialOrderId={selectedOrderId}
            onClose={() => setActiveView('dashboard')}
            onOrdersChanged={() => void loadClientData()}
          />
        ) : (
          <ExternalClientPortal
            user={user}
            variant="client"
            orders={orders}
            operations={operations}
            notifPerm={notifPerm}
            onEnableNotifications={() => {
              void requestNotificationPermission().then(setNotifPerm);
            }}
            onOpenCommande={openCommande}
            onOpenBilletage={() => setActiveView('billetage')}
          />
        )}
      </div>
    </AppLayout>
  );
}
