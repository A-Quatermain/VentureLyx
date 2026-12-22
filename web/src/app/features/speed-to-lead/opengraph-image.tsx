import { renderOgImage, OG_SIZE } from '@/lib/ogImage';

export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image() {
  return renderOgImage('Feature', 'Respond to leads before anyone else does');
}
