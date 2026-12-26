// GET /bundle-checkout/thanks — page after payment. See functions/service/bundleCheckoutThanks.ts.
import { handleBundleCheckoutThanks } from '../service/bundleCheckoutThanks';

export const onRequest: PagesFunction = ({ request }) => handleBundleCheckoutThanks(request);
