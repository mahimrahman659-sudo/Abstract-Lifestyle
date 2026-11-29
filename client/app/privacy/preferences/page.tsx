import type { Metadata } from 'next';
import { PrivacyPreferences } from '@/components/privacy/PrivacyPreferences';

export const metadata: Metadata = {
  title: 'Privacy preferences',
  description: 'Choose whether to allow optional first-party analytics.',
};

export default function PrivacyPreferencesPage() {
  return <PrivacyPreferences />;
}
