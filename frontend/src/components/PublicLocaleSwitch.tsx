import { Button, Dropdown } from 'antd';

import type { LocaleCode } from '../i18n';
import { getSupportedLocales, useI18n } from '../i18n';

export function PublicLocaleSwitch() {
  const { locale, setLocale, t } = useI18n();
  const supportedLocales = getSupportedLocales();

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      menu={{
        selectable: true,
        selectedKeys: [locale],
        items: supportedLocales.map((value) => ({
          key: value,
          label: value === 'zh-CN' ? t('ui.locale.zh_cn') : t('ui.locale.en_us'),
        })),
        onClick: ({ key }) => setLocale(key as LocaleCode),
      }}
    >
      <Button type="text" shape="circle" title={t('ui.locale.label')} aria-label={t('ui.locale.label')}>
        <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>
          {'\u{1F310}'}
        </span>
      </Button>
    </Dropdown>
  );
}
