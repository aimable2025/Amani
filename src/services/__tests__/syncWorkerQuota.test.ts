import { describe, expect, it } from 'vitest';
import { SYNC_QUOTA_CONFIG, shouldRunSyncPull } from '../SyncWorker';

describe('SyncWorker — régulation des quotas Firestore', () => {
  it('définit des intervalles distincts pour push, opérationnel et référentiels', () => {
    expect(SYNC_QUOTA_CONFIG.PUSH_INTERVAL_MS).toBe(10_000);
    expect(SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS).toBe(60_000);
    expect(SYNC_QUOTA_CONFIG.REFERENCE_PULL_INTERVAL_MS).toBe(300_000);
    expect(SYNC_QUOTA_CONFIG.REFERENCE_PULL_INTERVAL_MS).toBeGreaterThan(
      SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS
    );
  });

  it('autorise le premier pull au démarrage et bloque les rafales suivantes', () => {
    const t0 = 1_000_000;
    expect(
      shouldRunSyncPull({
        now: t0,
        lastPullAt: 0,
        minIntervalMs: SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS,
      })
    ).toBe(true);

    // 10 secondes plus tard : bloqué
    expect(
      shouldRunSyncPull({
        now: t0 + 10_000,
        lastPullAt: t0,
        minIntervalMs: SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS,
      })
    ).toBe(false);

    // 60 secondes plus tard : autorisé
    expect(
      shouldRunSyncPull({
        now: t0 + 60_000,
        lastPullAt: t0,
        minIntervalMs: SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS,
      })
    ).toBe(true);
  });

  it('espace les pulls de référentiels à 5 minutes', () => {
    const t0 = 2_000_000;
    expect(
      shouldRunSyncPull({
        now: t0 + 60_000,
        lastPullAt: t0,
        minIntervalMs: SYNC_QUOTA_CONFIG.REFERENCE_PULL_INTERVAL_MS,
      })
    ).toBe(false);

    expect(
      shouldRunSyncPull({
        now: t0 + 300_000,
        lastPullAt: t0,
        minIntervalMs: SYNC_QUOTA_CONFIG.REFERENCE_PULL_INTERVAL_MS,
      })
    ).toBe(true);
  });

  it('suspend les pulls automatiques quand l’onglet est masqué', () => {
    const t0 = 3_000_000;
    expect(
      shouldRunSyncPull({
        now: t0 + 600_000,
        lastPullAt: t0,
        minIntervalMs: SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS,
        isHidden: true,
      })
    ).toBe(false);
  });

  it('autorise un pull immédiat lorsque force=true (action manuelle ou reconnexion)', () => {
    const t0 = 4_000_000;
    expect(
      shouldRunSyncPull({
        now: t0 + 2_000,
        lastPullAt: t0,
        minIntervalMs: SYNC_QUOTA_CONFIG.REFERENCE_PULL_INTERVAL_MS,
        isHidden: true,
        force: true,
      })
    ).toBe(true);
  });
});
