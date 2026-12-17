// Marché de Pasly – fonctionnement sans réseau.
// Les copies sont rangées dans IndexedDB et non dans « caches » : les autres applis
// hébergées à la même adresse vident tous les caches quand elles se mettent à jour.
"use strict";
const FICHIERS = ["./", "manifest.webmanifest", "icon-192.png", "icon-512.png"];
const ATTENTE = 4000; // réseau trop lent : on ouvre la copie au bout de 4 s
const cle = u => new URL(u, self.registration.scope).href;

function base(){
  return new Promise((ok, ko) => {
    const r = indexedDB.open("marchePasly", 1);
    r.onupgradeneeded = () => ["fichiers", "reglages"].forEach(n => {
      if(!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n);
    });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
async function op(mode, fn){
  const d = await base();
  try{
    return await new Promise((ok, ko) => {
      const t = d.transaction("fichiers", mode), q = fn(t.objectStore("fichiers"));
      t.oncomplete = () => ok(q.result);
      t.onerror = t.onabort = () => ko(t.error);
    });
  }finally{ d.close(); }
}
async function garder(k, rep){
  if(!rep.ok) return;
  const type = rep.headers.get("content-type") || "", corps = await rep.arrayBuffer();
  if(corps.byteLength) await op("readwrite", s => s.put({ type, corps }, k));
}
async function copie(k){
  const c = await op("readonly", s => s.get(k)).catch(() => null);
  return c ? new Response(c.corps, { headers: { "content-type": c.type } }) : null;
}

self.addEventListener("install", e => e.waitUntil((async () => {
  await Promise.all(FICHIERS.map(async f => {
    const r = await fetch(cle(f), { cache: "no-cache" });
    if(!r.ok) throw new Error(f + " : " + r.status);
    await garder(cle(f), r);
  }));
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const r = e.request;
  if(r.method !== "GET" || !r.url.startsWith(self.registration.scope)) return;
  const k = r.mode === "navigate" ? cle("./") : r.url.split(/[?#]/)[0];
  const reseau = fetch(r.mode === "navigate" ? r.url : r, { cache: "no-cache" });
  e.waitUntil(reseau.then(x => garder(k, x.clone())).catch(() => {}));
  e.respondWith((async () => {
    const secours = new Promise(ok => setTimeout(async () => { const c = await copie(k); if(c) ok(c); }, ATTENTE));
    try{
      const x = await Promise.race([reseau, secours]);
      return x.status >= 500 ? (await copie(k)) || x : x;
    }catch(err){
      const c = await copie(k);
      if(c) return c;
      throw err;
    }
  })());
});
