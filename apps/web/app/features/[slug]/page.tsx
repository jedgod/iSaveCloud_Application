import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {FEATURE_AREAS, getFeatureArea} from '@/lib/feature-areas';
import {FeatureLanding} from './feature-landing';

type Props = {params: Promise<{slug: string}>};

export const dynamicParams = false;
export function generateStaticParams() {
  return FEATURE_AREAS.map(area => ({slug: area.slug}));
}

export async function generateMetadata({params}: Props): Promise<Metadata> {
  const area = getFeatureArea((await params).slug);
  return area ? {title: `${area.title} | iSaveCloud`, description: area.intro} : {};
}

// One landing page per feature area, all built from the same data (lib/feature-areas.ts and lib/feature-landing-copy.ts).
export default async function FeatureAreaPage({params}: Props) {
  const area = getFeatureArea((await params).slug);
  if (!area) notFound();
  return <FeatureLanding area={area} />;
}
