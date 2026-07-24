import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

import { api } from '../api/client';
import type { ReceiptJob } from '../api/types';


interface TaskEventEnvelope<TPayload = Record<string, unknown>> {
  id: number;
  type: string;
  created_at: string;
  payload: TPayload;
}

interface ReceiptJobUpdatedPayload {
  job_id: number;
  ledger_id: number;
  attachment_id: number;
  status: ReceiptJob['status'];
  updated_at: string;
}

const TaskEventsConnectedContext = createContext(false);

export function useTaskEventsConnected() {
  return useContext(TaskEventsConnectedContext);
}

export function TaskEventsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const events = new EventSource('/api/events', { withCredentials: true });

    events.onopen = () => {
      setConnected(true);
      void queryClient.invalidateQueries({ queryKey: ['receipt-job'] });
    };
    events.onerror = () => {
      setConnected(false);
    };
    events.addEventListener('receipt_job.updated', (rawEvent) => {
      let event: TaskEventEnvelope<ReceiptJobUpdatedPayload>;
      try {
        event = JSON.parse((rawEvent as MessageEvent<string>).data) as TaskEventEnvelope<ReceiptJobUpdatedPayload>;
      } catch (_error) {
        return;
      }
      const { job_id: jobId, ledger_id: ledgerId } = event.payload;
      if (!Number.isInteger(jobId) || !Number.isInteger(ledgerId)) {
        return;
      }
      const ledgerKey = String(ledgerId);
      void api.get<ReceiptJob>(`/ledgers/${ledgerId}/receipt-jobs/${jobId}`).then((job) => {
        queryClient.setQueryData(['receipt-job', ledgerKey, jobId], job);
        void queryClient.invalidateQueries({ queryKey: ['receipt-jobs', ledgerKey] });
      }).catch(() => {
        void queryClient.invalidateQueries({ queryKey: ['receipt-job', ledgerKey, jobId] });
      });
    });

    return () => {
      events.close();
      setConnected(false);
    };
  }, [queryClient]);

  return (
    <TaskEventsConnectedContext.Provider value={connected}>
      {children}
    </TaskEventsConnectedContext.Provider>
  );
}
