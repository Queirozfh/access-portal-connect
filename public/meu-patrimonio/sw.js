const CACHE_NAME='meu-patrimonio-shell-v69';
const APP_BASE=new URL('./',self.location.href);
const APP_FILES=['./','./index.html','./styles.css','./bridge.js','./app.js','./financial-entries.js','./financial-assets.js','./financial-installments.js','./financial-reports.js','./financial-collections.js','./admin-access-search.js','./financing.js','./finance-enhancements.js','./privacy-share.js','./finance-tools.js','./business-profile.js','./business-reports.js','./business-reports.css','./access-levels.js','./business-workspaces.js','./business-workspaces.css','./subscriptions.js','./subscriptions.css','./tutorial.js','./tutorial-default.md','./dashboard-refresh.js','./dashboard-refresh.css','./card-refresh.css','./card-ledger.js','./spending-insights.js','./spending-insights.css','./card-invoice-payments.js','./card-invoice-payments.css','./user-enhancements.js','./user-enhancements.css','./google-calendar.js','./visual-polish.css','./navigation-tools.js','./navigation-tools.css'].map(path=>new URL(path,APP_BASE).href);
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('meu-patrimonio-shell-')&&key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin)return;
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(()=>caches.match(new URL('./index.html',APP_BASE).href)));
    return;
  }
  if(APP_FILES.includes(request.url))event.respondWith(caches.match(request).then(cached=>cached||fetch(request)));
});
