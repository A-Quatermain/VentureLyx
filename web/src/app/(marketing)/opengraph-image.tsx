import { renderOgImage, OG_SIZE } from '@/lib/ogImage';

export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image() {
  return renderOgImage('Growth platform for local service businesses', 'Customers can’t find you. We fix that.');
}
