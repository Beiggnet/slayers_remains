import type { ServiceStatus } from '@slayers-remains/shared';
import { useEffect, useState } from 'react';
import { checkRealtime, fetchHealth } from './status';

type Status = ServiceStatus | 'pending';

const LABELS: Record<Status, string> = {
  pending: 'Vérification…',
  ok: 'Connecté',
  error: 'Injoignable',
};

/** Aide au développement : vérifie que chaque service répond. Absent du site publié. */
export function StatusPanel() {
  const [server, setServer] = useState<Status>('pending');
  const [database, setDatabase] = useState<Status>('pending');
  const [realtime, setRealtime] = useState<Status>('pending');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    fetchHealth(signal).then(
      (health) => {
        setServer(health.server);
        setDatabase(health.database);
      },
      () => {
        if (signal.aborted) return;
        setServer('error');
        setDatabase('error');
      },
    );
    checkRealtime().then(
      () => !signal.aborted && setRealtime('ok'),
      () => !signal.aborted && setRealtime('error'),
    );

    return () => controller.abort();
  }, []);

  return (
    <section>
      <h2>État des services</h2>
      <dl aria-live="polite">
        <StatusRow name="Serveur" status={server} />
        <StatusRow name="Base de données" status={database} />
        <StatusRow name="Temps réel" status={realtime} />
      </dl>
    </section>
  );
}

function StatusRow({ name, status }: { name: string; status: Status }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd data-status={status}>{LABELS[status]}</dd>
    </div>
  );
}
