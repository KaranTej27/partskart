import { useLocalSearchParams } from 'expo-router';

import { Job } from '@/screens/job';

export default function JobRoute() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return <Job token={token} />;
}
