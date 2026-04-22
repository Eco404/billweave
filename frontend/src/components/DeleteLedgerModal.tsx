import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal, Space, message } from 'antd';

import { api } from '../api/client';
import type { Ledger } from '../api/types';
import { useI18n } from '../i18n';

interface DeleteLedgerModalProps {
  open: boolean;
  ledger: Ledger | null;
  onClose: () => void;
  onDeleted: () => Promise<void> | void;
}

interface DeleteLedgerFormValues {
  ledgerName: string;
}

export function DeleteLedgerModal({ open, ledger, onClose, onDeleted }: DeleteLedgerModalProps) {
  const { t } = useI18n();
  const [form] = Form.useForm<DeleteLedgerFormValues>();

  useEffect(() => {
    if (!open) {
      form.resetFields();
    }
  }, [form, open]);

  const deleteMutation = useMutation({
    mutationFn: async (values: DeleteLedgerFormValues) => {
      if (!ledger) {
        throw new Error(t('ui.ledgers.not_found'));
      }
      if (values.ledgerName.trim() !== ledger.name) {
        throw new Error(t('ui.ledgers.delete_name_mismatch'));
      }
      return api.delete(`/ledgers/${ledger.id}`);
    },
    onSuccess: async () => {
      message.success(t('ui.ledgers.delete_success'));
      await onDeleted();
      onClose();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : t('ui.ledgers.delete_failed'));
    },
  });

  return (
    <Modal
      open={open}
      title={ledger ? t('ui.ledgers.delete_title_with_name', { name: ledger.name }) : t('ui.ledgers.delete_title')}
      onCancel={onClose}
      footer={null}
      wrapClassName="billweave-modal"
      destroyOnHidden
    >
      <div className="stack">
        <Alert type="warning" message={t('ui.ledgers.delete_warning')} />
        <Form form={form} layout="vertical" onFinish={(values) => deleteMutation.mutate(values)}>
          <Form.Item
            label={t('ui.ledgers.delete_input_label')}
            name="ledgerName"
            rules={[{ required: true, message: t('ui.ledgers.name_required') }]}
          >
            <Input placeholder={ledger?.name ?? ''} />
          </Form.Item>
          <Space className="modal-actions">
            <Button type="primary" danger htmlType="submit" loading={deleteMutation.isPending}>
              {t('ui.ledgers.delete_confirm_action')}
            </Button>
            <Button onClick={onClose}>{t('ui.common.cancel')}</Button>
          </Space>
        </Form>
      </div>
    </Modal>
  );
}
