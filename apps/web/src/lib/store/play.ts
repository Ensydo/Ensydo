/** Play's page for this app's subscription to `product` (cancel, payment method, resubscribe) */
export function playManageUrl(product: string | undefined, packageName = 'com.ensydo.app'): string {
  const url = new URL('https://play.google.com/store/account/subscriptions');
  if (product) {
    url.searchParams.set('sku', product);
    url.searchParams.set('package', packageName);
  }
  return url.href;
}
