import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, InputNumber, Space, Typography, message } from 'antd';
import { useEffect } from 'react';

import { api } from '../api/client';
import type { ReceiptMaintenanceCleanupResult, ReceiptMaintenanceSettings as Settings } from '../api/types';
import { useI18n } from '../i18n';


export function ReceiptMaintenanceSettings() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<Settings>();
  const settingsQuery = useQuery({
    queryKey: ['receipt-maintenance-settings'],
    queryFn: () => api.get<Settings>('/system/maintenance/receipt'),
  });
  const saveMutation = useMutation({
    mutationFn: (payload: Settings) => api.put<Settings>('/system/maintenance/receipt', payload),
    onSuccess: async () => {
      message.success(t('ui.system.maintenance_saved'));
      await queryClient.invalidateQueries({ queryKey: ['receipt-maintenance-settings'] });
    },
    onError: (error: Error) => message.error(error.message),
  });
  const cleanupMutation = useMutation({
    mutationFn: () => api.post<ReceiptMaintenanceCleanupResult>('/system/maintenance/receipt/cleanup'),
    onSuccess: (result) => message.success(t('ui.system.maintenance_cleanup_result', {
      versions: result.removed_result_versions,
      jobs: result.removed_failed_jobs,
    })),
    onError: (error: Error) => message.error(error.message),
  });

  useEffect(() => {
    if (settingsQuery.data) {
      form.setFieldsValue(settingsQuery.data);
    }
  }, [form, settingsQuery.data]);

  return (
    <div className="stack-tight">
      <div>
        <Typography.Title level={4} style={{ margin: 0 }}>{t('ui.system.receipt_maintenance')}</Typography.Title>
        <Typography.Text type="secondary">{t('ui.system.receipt_maintenance_hint')}</Typography.Text>
      </div>
      <Form
        form={form}
        layout="vertical"
        onFinish={(values) => saveMutation.mutate(values)}
      >
        <div className="responsive-form-grid">
          <Form.Item
            name="result_version_retention_count"
            label={t('ui.system.result_version_retention_count')}
            rules={[{ required: true }]}
          >
            <InputNumber min={1} max={1000} precision={0} />
          </Form.Item>
          <Form.Item
            name="failed_job_retention_days"
            label={t('ui.system.failed_job_retention_days')}
            rules={[{ required: true }]}
          >
            <InputNumber min={1} max={3650} precision={0} />
          </Form.Item>
        </div>
        <Space wrap>
          <Button type="primary" htmlType="submit" loading={saveMutation.isPending}>
            {t('ui.common.save')}
          </Button>
          <Button loading={cleanupMutation.isPending} onClick={() => cleanupMutation.mutate()}>
            {t('ui.system.cleanup_now')}
          </Button>
        </Space>
      </Form>
    </div>
  );
}
