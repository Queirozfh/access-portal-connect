const CACHE_NAME='meu-patrimonio-shell-v95';
const APP_BASE=new URL('./',self.location.href);
const APP_FILES=['./workflow-improvements.js?v=1','./admin-gate.js?v=95','./','./index.html','./styles.css?v=76','./bridge.js?v=95','./app.js?v=93','./financing.js?v=90','./finance-enhancements.js?v=93','./privacy-share.js','./finance-tools.js','./business-profile.js?v=93','./business-reports.js','./business-reports.css','./access-levels.js?v=95','./business-workspaces.js','./business-workspaces.css','./subscriptions.js?v=95','./subscriptions.css?v=85','./tutorial.js','./tutorial-default.md','./dashboard-refresh.js?v=93','./dashboard-refresh.css','./card-refresh.css','./collection-layout.css','./card-ledger.js','./spending-insights.js','./spending-insights.css','./card-invoice-payments.js','./card-invoice-payments.css','./user-enhancements.js?v=93','./user-enhancements.css?v=72','./google-calendar.js?v=74','./visual-polish.css','./navigation-tools.js?v=94','./productivity-improvements.js?v=93','./navigation-tools.css','./calculator-tabs.js?v=89','./calculator-tabs.css','./card-layout-fix.css','./finance-panel.css?v=93','./interface-icons.js?v=93'].map(path=>new URL(path,APP_BASE).href);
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
