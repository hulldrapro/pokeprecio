/* CardCalc — 🔄 sincronizar la colección con el PC por la WiFi de la casa (scripts/servidor-pc.js).
   Cada carta lleva _m (cuándo se cambió) y las quitadas quedan en "borradas" (uid → cuándo), así al unir
   dos copias gana el cambio más reciente y una carta borrada no revive. Este archivo también lo usa el servidor. */
'use strict';

function unirColecciones(a, b) {
  const borradas = { ...(a.borradas || {}) };
  for (const [u, t] of Object.entries(b.borradas || {})) borradas[u] = Math.max(borradas[u] || 0, t);
  const m = new Map();
  for (const c of [...(a.coleccion || []), ...(b.coleccion || [])]) {
    if (!c || !c.uid) continue;
    const v = m.get(c.uid); if (!v || (c._m || 0) > (v._m || 0)) m.set(c.uid, c);
  }
  // shortcut: las lápidas no se limpian nunca (unos bytes por carta borrada), limpiar las de >1 año si algún día pesan
  return { coleccion: [...m.values()].filter((c) => !(borradas[c.uid] >= (c._m || 0))), borradas };
}

if (typeof module !== 'undefined') module.exports = { unirColecciones };
else (() => {
  const t = unirColecciones(
    { coleccion: [{ uid: 'a', _m: 1, n: 1 }, { uid: 'b', _m: 1 }], borradas: {} },
    { coleccion: [{ uid: 'a', _m: 2, n: 2 }, { uid: 'c', _m: 3 }], borradas: { b: 2 } });
  console.assert(t.coleccion.length === 2 && t.coleccion[0].n === 2 && t.coleccion[1].uid === 'c' && t.borradas.b === 2, 'unirColecciones');

  // en el PC la app viene del mismo servidor; en el celular se usa la dirección escrita en Ajustes
  const enPC = !nativo && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const base = () => (enPC ? '' : (leer('syncDir', '') ? `http://${leer('syncDir', '').replace(/^https?:\/\//, '').replace(/\/+$/, '')}` : null));
  let enCurso = false, otraVez = false, tGuardar;

  async function sincronizar(manual = false) {
    const b = base(); if (b == null) return;
    if (enCurso) { otraVez = true; return; } // un cambio que llega durante otra sincronización no se pierde
    enCurso = true;
    const info = $('#aj-sync-info');
    try {
      const r = await fetch(`${b}/api/sync`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Codigo': leer('syncCodigo', '') },
        body: JSON.stringify({ coleccion: leer('coleccion', []), borradas: leer('borradas', {}) }),
        signal: AbortSignal.timeout(15000), // una conexión colgada no puede bloquear las siguientes
      });
      if (r.status === 403) throw new Error('código incorrecto');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const remoto = await r.json();
      const antes = JSON.stringify(leer('coleccion', []));
      // se une otra vez con lo local por si agregaste algo mientras viajaba la respuesta
      const u = unirColecciones({ coleccion: leer('coleccion', []), borradas: leer('borradas', {}) }, remoto);
      guardar('borradas', u.borradas);
      if (JSON.stringify(u.coleccion) !== antes) {
        guardar('coleccion', u.coleccion, false);
        if ($('#vista-coleccion').classList.contains('activa') && $('#modal').hidden) pintarColeccion();
      }
      guardar('syncFecha', Date.now());
      if (info) info.textContent = `✓ Sincronizado: ${new Date().toLocaleTimeString(LOCALE())} · ${u.coleccion.length} carta(s)`;
    } catch (e) {
      if (info) info.textContent = `✗ No se pudo conectar con el PC (${e.message}). ¿Mismo WiFi y servidor abierto?`;
      if (manual) alert(`No se pudo sincronizar: ${e.message}`);
    } finally {
      enCurso = false;
      if (otraVez) { otraVez = false; setTimeout(sincronizar, 300); }
    }
  }
  window.sincronizar = sincronizar;
  window.programarSync = () => { clearTimeout(tGuardar); tGuardar = setTimeout(sincronizar, 1500); };

  // al abrir, cada 20 s con la app a la vista y al volver a ella
  setTimeout(sincronizar, 1500);
  setInterval(() => { if (!document.hidden) sincronizar(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(); });

  // Ajustes
  const dir = $('#aj-sync-dir'), cod = $('#aj-sync-codigo');
  if (enPC) {
    $('#aj-sync-campos').hidden = true;
    fetch('/api/info').then((r) => r.json()).then((i) => {
      $('#aj-sync-pc').innerHTML = `Este PC es el centro. En el celular, en Ajustes → Sincronizar, escribe:<br>Dirección <b>${esc(i.direccion)}</b> · código <b>${esc(i.codigo)}</b>`;
    }).catch(() => {});
  } else {
    dir.value = leer('syncDir', ''); cod.value = leer('syncCodigo', '');
    $('#btn-sync').addEventListener('click', () => {
      guardar('syncDir', dir.value.trim()); guardar('syncCodigo', cod.value.trim());
      sincronizar(true);
    });
  }
})();
