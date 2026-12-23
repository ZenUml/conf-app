(()=>{const f=window.fetch;window.fetch=async(i,o)=>{const u=String(i&&i.url||i);
if(!u.includes('/api/plan-usage'))return f(i,o);
const K='~712020888717c7f03842dab149754163a710ba';
return new Response(JSON.stringify({totalMacros:104,macrosLimit:100,overLimitSpaces:[{spaceKey:K,macroCount:104}],spaces:[{spaceKey:K,macroCount:104,lastUpdated:new Date().toISOString()}],isStale:false}),{status:200,headers:{'content-type':'application/json'}})}})()
