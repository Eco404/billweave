import { Card } from 'antd';

import { ModelProviderManager } from '../components/ModelProviderManager';


export function ModelProvidersPage() {
  return (
    <Card className="page-card">
      <ModelProviderManager shared={false} />
    </Card>
  );
}
