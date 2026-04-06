import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal, Space, message } from 'antd';

import { api } from '../api/client';
import type { Ledger } from '../api/types';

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
  const [form] = Form.useForm<DeleteLedgerFormValues>();

  useEffect(() => {
    if (!open) {
      form.resetFields();
    }
  }, [form, open]);

  const deleteMutation = useMutation({
    mutationFn: async (values: DeleteLedgerFormValues) => {
      if (!ledger) {
        throw new Error('账本不存在');
      }
      if (values.ledgerName.trim() !== ledger.name) {
        throw new Error('输入的账本名称不匹配');
      }
      return api.delete<{ message: string }>(`/ledgers/${ledger.id}`);
    },
    onSuccess: async () => {
      message.success('账本已删除');
      await onDeleted();
      onClose();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '删除账本失败');
    },
  });

  return (
    <Modal
      open={open}
      title={ledger ? `删除账本：${ledger.name}` : '删除账本'}
      onCancel={onClose}
      footer={null}
      wrapClassName="billweave-modal"
      destroyOnHidden
    >
      <div className="stack">
        <Alert
          type="warning"
          message="删除后会一并删除该账本下的账单、成员、结算批次以及所有存储票据，且无法恢复。"
        />
        <Form form={form} layout="vertical" onFinish={(values) => deleteMutation.mutate(values)}>
          <Form.Item
            label="请输入账本名称确认删除"
            name="ledgerName"
            rules={[{ required: true, message: '请输入账本名称' }]}
          >
            <Input placeholder={ledger?.name ?? ''} />
          </Form.Item>
          <Space className="modal-actions">
            <Button type="primary" danger htmlType="submit" loading={deleteMutation.isPending}>
              确认删除
            </Button>
            <Button onClick={onClose}>取消</Button>
          </Space>
        </Form>
      </div>
    </Modal>
  );
}
