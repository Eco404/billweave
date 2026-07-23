import { ModelProviderManager } from '../../components/ModelProviderManager';
import { useI18n } from '../../i18n';
import { MobilePage } from '../components/MobilePage';


export function MobileModelProvidersPage() {
  const { t } = useI18n();
  return (
    <MobilePage title={t('ui.model.personal_title')} leftMode="back" backFallback="/mobile/settings">
      <ModelProviderManager shared={false} compact />
    </MobilePage>
  );
}
