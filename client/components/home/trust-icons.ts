import type { ReactElement, SVGProps } from 'react';
import {
  BanknoteIcon,
  PackageIcon,
  ShieldIcon,
  SupportIcon,
} from '@/components/ui/icons';
import type { TrustItem } from '@/config/site';

type IconProps = SVGProps<SVGSVGElement>;
type IconComponent = (props: IconProps) => ReactElement;

/** Shared trust-item icon map (trust + support section). */
export const trustIcons: Record<TrustItem['icon'], IconComponent> = {
  cod: BanknoteIcon,
  orders: PackageIcon,
  shield: ShieldIcon,
  support: SupportIcon,
};
