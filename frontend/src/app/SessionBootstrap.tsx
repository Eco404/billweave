import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App as AntApp, Spin } from 'antd';
import type { ReactNode } from 'react';

import { api } from '../api/client';
import type { CurrentUser, SetupStatus } from '../api/types';
import { LoginPage } from '../pages/LoginPage';
import { SetupPage } from '../pages/SetupPage';

interface SessionBootstrapProps {
  children: (props: { user: CurrentUser; onLogout: () => Promise<void> }) => ReactNode;
}

export function SessionBootstrap({ children }: SessionBootstrapProps) {
  const queryClient = useQueryClient();
  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api.get<SetupStatus>('/setup/status'),
  });
  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: () => api.get<CurrentUser>('/auth/me'),
    retry: false,
    enabled: setupQuery.data?.initialized === true,
  });

  const handleLogout = async () => {
    await api.post<{ message: string }>('/auth/logout');
    queryClient.setQueryData(['session'], null);
  };

  if (setupQuery.isLoading || (setupQuery.data?.initialized && sessionQuery.isLoading)) {
    return (
      <div className="center-screen">
        <Spin size="large" />
      </div>
    );
  }

  if (!setupQuery.data?.initialized) {
    return (
      <AntApp>
        <SetupPage
          onDone={async () => {
            await queryClient.invalidateQueries({ queryKey: ['setup-status'] });
            await queryClient.invalidateQueries({ queryKey: ['session'] });
          }}
        />
      </AntApp>
    );
  }

  if (!sessionQuery.data) {
    return (
      <AntApp>
        <LoginPage
          onDone={async () => {
            await queryClient.invalidateQueries({ queryKey: ['session'] });
          }}
        />
      </AntApp>
    );
  }

  return <AntApp>{children({ user: sessionQuery.data, onLogout: handleLogout })}</AntApp>;
}
