import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, List, Modal, Popconfirm, Space, Tag, Typography, message } from 'antd';

import { api } from '../api/client';
import { formatDateTime } from '../app/format';
import type { Attachment, AttachmentUploadResponse, Expense, ReceiptJob } from '../api/types';

interface ExpenseReceiptModalProps {
  open: boolean;
  ledgerId: string;
  expense: Expense | null;
  attachments: Attachment[];
  receiptJobs: ReceiptJob[];
  canManage: boolean;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}

function buildAttachmentFileUrl(ledgerId: string, attachmentId: number) {
  return `/api/ledgers/${ledgerId}/attachments/${attachmentId}/file`;
}

export function ExpenseReceiptModal({
  open,
  ledgerId,
  expense,
  attachments,
  receiptJobs,
  canManage,
  onClose,
  onChanged,
}: ExpenseReceiptModalProps) {
  const expenseAttachments = useMemo(
    () => attachments.filter((attachment) => attachment.expense_id === expense?.id),
    [attachments, expense?.id],
  );

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!expense) {
        throw new Error('账单不存在');
      }
      const formData = new FormData();
      formData.append('file', file);
      const uploaded = await api.post<AttachmentUploadResponse>(`/ledgers/${ledgerId}/attachments`, formData);
      await api.patch<Expense>(`/ledgers/${ledgerId}/expenses/${expense.id}`, {
        attachment_id: uploaded.attachment.id,
        receipt_parse_job_id: null,
      });
      return uploaded;
    },
    onSuccess: async () => {
      message.success('票据已添加');
      await onChanged();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '票据上传失败');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (attachmentId: number) => {
      await api.delete<{ message: string }>(`/ledgers/${ledgerId}/attachments/${attachmentId}`);
    },
    onSuccess: async () => {
      message.success('票据已删除');
      await onChanged();
    },
    onError: (error) => {
      message.error(error instanceof Error ? error.message : '票据删除失败');
    },
  });

  const disabledByState = !canManage || !expense || expense.is_locked;

  return (
    <Modal
      open={open}
      title="票据管理"
      onCancel={onClose}
      footer={null}
      wrapClassName="billweave-modal"
      destroyOnHidden
      width={920}
    >
      <div className="stack">

        <input
          id="expense-receipt-upload"
          type="file"
          accept=".pdf,image/*"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              uploadMutation.mutate(file);
            }
            event.target.value = '';
          }}
        />

        <Space wrap>
          <Button
            type="primary"
            disabled={disabledByState || expenseAttachments.length > 0}
            loading={uploadMutation.isPending}
            onClick={() => document.getElementById('expense-receipt-upload')?.click()}
          >
            添加票据
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </Space>

        {expenseAttachments.length === 0 ? (
          <Alert type="info" message="当前账单还没有关联票据。" />
        ) : (
          <List
            dataSource={expenseAttachments}
            renderItem={(attachment) => {
              const job = receiptJobs.find((item) => item.attachment_id === attachment.id) ?? null;
              const isDeletingCurrent =
                deleteMutation.isPending && deleteMutation.variables === attachment.id;

              return (
                <List.Item>
                  <List.Item.Meta
                    title={
                      <Space wrap size="small">
                        <Typography.Text strong>{attachment.file_name}</Typography.Text>
                        <Tag>{attachment.mime_type}</Tag>
                        {job ? <Tag color={job.status === 'done' ? 'green' : 'blue'}>{job.status}</Tag> : null}
                        <a
                          href={buildAttachmentFileUrl(ledgerId, attachment.id)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          查看
                        </a>
                        <Popconfirm
                          title="删除这张票据？"
                          onConfirm={() => deleteMutation.mutate(attachment.id)}
                          okText="删除"
                          cancelText="取消"
                          disabled={disabledByState}
                        >
                          <Button
                            type="link"
                            danger
                            disabled={disabledByState || isDeletingCurrent}
                            style={{ paddingInline: 0 }}
                          >
                            删除
                          </Button>
                        </Popconfirm>
                      </Space>
                    }
                    description={
                      <div className="stack-tight">
                        <Typography.Text type="secondary">
                          上传时间：{formatDateTime(attachment.created_at)}
                        </Typography.Text>
                        {job?.error_message ? (
                          <Typography.Text type="danger">{job.error_message}</Typography.Text>
                        ) : null}
                      </div>
                    }
                  />
                </List.Item>
              );
            }}
          />
        )}
      </div>
    </Modal>
  );
}
