import { renderOgImage, OG_SIZE } from '@/lib/ogImage';

export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image() {
  return renderOgImage('For outdoor living companies', 'Built for how outdoor living projects actually get sold');
}
