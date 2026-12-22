import { renderOgImage, OG_SIZE } from '@/lib/ogImage';

export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image() {
  return renderOgImage('Feature', 'Find out what’s actually broken on your site');
}
