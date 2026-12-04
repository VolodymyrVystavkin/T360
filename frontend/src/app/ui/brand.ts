export const BRAND_NAME = 'T360';
export const LANDING_TITLE = `${BRAND_NAME} | Browser CAD & Tolerance Analysis`;

export function brandedTitle(page: string): string {
  return `${page} | ${BRAND_NAME}`;
}
