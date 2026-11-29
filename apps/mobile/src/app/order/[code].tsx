import { useLocalSearchParams } from 'expo-router';

import { OrderTracking } from '@/screens/order';

export default function OrderRoute() {
  const { code } = useLocalSearchParams<{ code: string }>();
  return <OrderTracking code={code} />;
}
