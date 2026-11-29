import { useLocalSearchParams } from 'expo-router';

import { Check } from '@/screens/check';

export default function CheckRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Check id={id} />;
}
