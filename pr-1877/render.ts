import { handleBundleCheckoutPage } from 'SRC/functions/service/bundleCheckout';
import fs from 'fs';
(async()=>{for (const [n,q] of [['custom-domain','ref=unknown_atlassian_domain__ENG&space=ENG&surface=plan_usage'],['normal','ref=example-tenant__ENG&space=ENG&surface=plan_usage']]) {
 const r=await handleBundleCheckoutPage(new Request('https://conf-lite.zenuml.com/bundle-checkout?'+q),{track:async()=>{}});
 fs.writeFileSync(`${process.argv[2]}-${n}.html`,await r.text()); console.log(process.argv[2],n,r.status);}})();
