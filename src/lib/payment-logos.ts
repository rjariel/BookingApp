/**
 * Logos for payment methods, keyed by the method's name (lowercased, spaces
 * removed). Files live in public/payment-logos/ and come from each provider's
 * official source. A method with no entry shows its name only.
 */
const LOGOS: Record<string, string> = {
  gcash: '/payment-logos/gcash.svg',
  bdo: '/payment-logos/bdo.svg',
  bpi: '/payment-logos/bpi.svg',
  securitybank: '/payment-logos/securitybank.png',
  unionbank: '/payment-logos/unionbank.svg',
};

export function paymentLogo(name: string): string | null {
  return LOGOS[name.toLowerCase().replace(/\s+/g, '')] ?? null;
}
