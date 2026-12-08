/* CardCalc — 🔄 sincronizar colección, deseos y mazos con el PC por la WiFi de la casa (scripts/servidor-pc.js).
   Cada elemento lleva _m (cuándo se cambió) y los quitados quedan en lápidas (clave → cuándo), así al unir
   dos copias gana el cambio más reciente y lo borrado no revive. Este archivo también lo usa el servidor. */
'use strict';

// lista → campo que identifica cada elemento; las lápidas de la colección se llaman "borradas" (así eran en v2.9.0)
const LISTAS_SYNC = { coleccion: 'uid', deseos: 'key', mazos: 'id' };
const lapidasDe = (l) => (l === 'coleccion' ? 'borradas' : `borradas_${l}`);

function unirColecciones(a, b, clave = 'uid') {
  const borradas = { ...(a.borradas || {}) };
  for (const [u, t] of Object.entries(b.borradas || {})) borradas[u] = Math.max(borradas[u] || 0, t);
  const m = new Map();
  for (const c of [...(a.coleccion || []), ...(b.coleccion || [])]) {
    if (!c || c[clave] == null) continue;
    const v = m.get(c[clave]); if (!v || (c._m || 0) > (v._m || 0)) m.set(c[clave], c);
  }
  // shortcut: las lápidas no se limpian nunca (unos bytes por elemento borrado), limpiar las de >1 año si algún día pesan
  return { coleccion: [...m.values()].filter((c) => !(borradas[c[clave]] >= (c._m || 0))), borradas };
}

// une todas las listas que traiga "b" sobre "a" (objetos { coleccion, borradas, deseos, borradas_deseos, ... })
function unirTodo(a, b) {
  const r = { ...a };
  for (const [l, clave] of Object.entries(LISTAS_SYNC)) {
    if (!Array.isArray(b[l])) continue;
    const u = unirColecciones({ coleccion: a[l], borradas: a[lapidasDe(l)] }, { coleccion: b[l], borradas: b[lapidasDe(l)] }, clave);
    r[l] = u.coleccion; r[lapidasDe(l)] = u.borradas;
  }
  return r;
}

if (typeof module !== 'undefined') module.exports = { unirColecciones, unirTodo, LISTAS_SYNC };
else (() => {
  const t = unirColecciones(
    { coleccion: [{ uid: 'a', _m: 1, n: 1 }, { uid: 'b', _m: 1 }], borradas: {} },
    { coleccion: [{ uid: 'a', _m: 2, n: 2 }, { uid: 'c', _m: 3 }], borradas: { b: 2 } });
  console.assert(t.coleccion.length === 2 && t.coleccion[0].n === 2 && t.coleccion[1].uid === 'c' && t.borradas.b === 2, 'unirColecciones');
  const t2 = unirTodo({ deseos: [{ key: 'x', _m: 1 }] }, { deseos: [{ key: 'y', _m: 1 }], borradas_deseos: { x: 5 } });
  console.assert(t2.deseos.length === 1 && t2.deseos[0].key === 'y' && !t2.coleccion, 'unirTodo');

  // en el PC la app viene del mismo servidor; en el celular se usa la dirección escrita en Ajustes
  const enPC = !nativo && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const limpiar = (d) => d.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const base = () => (enPC ? '' : (leer('syncDir', '') ? `http://${limpiar(leer('syncDir', ''))}` : null));
  const local = () => { const d = {}; for (const l of Object.keys(LISTAS_SYNC)) { d[l] = leer(l, []); d[lapidasDe(l)] = leer(lapidasDe(l), {}); } return d; };
  let enCurso = false, otraVez = false, tGuardar, ultimaBusqueda = 0;
  // sin cambios aquí desde la última vez → solo se pregunta al PC si cambió algo allá (unos bytes en vez de ~500 KB)
  let sucio = true, ultimaVer = null;

  // puntico en la barra de arriba: verde = sincronizado, rojo = sin conexión con el PC
  const punto = document.createElement('span'); punto.id = 'sync-punto'; punto.setAttribute('role', 'status');
  document.querySelector('.marca')?.appendChild(punto);
  const marcar = (ok) => {
    punto.hidden = base() == null;
    punto.className = ok ? 'ok' : 'error';
    punto.title = ok ? 'Sincronizado con el PC' : 'Sin conexión con el PC';
    punto.setAttribute('aria-label', punto.title);
  };
  punto.hidden = true;

  // el router a veces cambia la dirección del PC: probar las 254 de la misma red buscando el servidor de CardCalc
  async function buscarPC() {
    const m = limpiar(leer('syncDir', '')).match(/^(\d+\.\d+\.\d+)\.\d+(?::(\d+))?$/);
    if (enPC || !m || Date.now() - ultimaBusqueda < 5 * 60e3) return null; // como mucho una búsqueda cada 5 min
    ultimaBusqueda = Date.now();
    for (let i = 1; i < 255; i += 32) {
      const lote = []; for (let j = i; j < Math.min(i + 32, 255); j++) lote.push(`${m[1]}.${j}:${m[2] || 8765}`);
      const hallado = await Promise.any(lote.map(async (d) => {
        const j = await (await fetch(`http://${d}/api/hola`, { signal: AbortSignal.timeout(1500) })).json();
        if (j.app !== 'CardCalc') throw new Error('otro'); return d;
      })).catch(() => null);
      if (hallado) return hallado;
    }
    return null;
  }

  function repintar(cambiadas) {
    if (!$('#modal').hidden) return; // no cambiar la pantalla debajo de una ventana abierta
    if (cambiadas.has('coleccion') && $('#vista-coleccion').classList.contains('activa')) pintarColeccion();
    if (cambiadas.has('deseos') && $('#vista-deseos').classList.contains('activa')) pintarDeseos();
    if (cambiadas.has('mazos') && $('#vista-mazos').classList.contains('activa')) pintarMazos();
  }

  async function sincronizar(manual = false) {
    const b = base(); if (b == null) return;
    if (enCurso) { otraVez = true; return; } // un cambio que llega durante otra sincronización no se pierde
    enCurso = true;
    const info = $('#aj-sync-info');
    const ligero = !sucio && ultimaVer != null;
    sucio = false; // lo que se cambie mientras viaja vuelve a marcarlo (programarSync)
    try {
      const r = await fetch(`${b}/api/sync`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Codigo': leer('syncCodigo', '') },
        body: JSON.stringify(ligero ? { ver: ultimaVer } : local()),
        signal: AbortSignal.timeout(15000), // una conexión colgada no puede bloquear las siguientes
      });
      if (r.status === 403) throw Object.assign(new Error('código incorrecto'), { codigo: true });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const remoto = await r.json();
      ultimaVer = remoto._ver ?? null;
      if (remoto.igual) { guardar('syncFecha', Date.now()); marcar(true); if (info) info.textContent = `✓ Sincronizado: ${new Date().toLocaleTimeString(LOCALE())} · ${leer('coleccion', []).length} carta(s)`; return; }
      // se une otra vez con lo local por si agregaste algo mientras viajaba la respuesta
      const antes = local(), u = unirTodo(antes, remoto), cambiadas = new Set();
      for (const l of Object.keys(LISTAS_SYNC)) {
        if (JSON.stringify(u[lapidasDe(l)]) !== JSON.stringify(antes[lapidasDe(l)])) guardar(lapidasDe(l), u[lapidasDe(l)]);
        if (JSON.stringify(u[l]) !== JSON.stringify(antes[l])) { guardar(l, u[l], false); cambiadas.add(l); }
      }
      repintar(cambiadas);
      guardar('syncFecha', Date.now()); marcar(true);
      if (info) info.textContent = `✓ Sincronizado: ${new Date().toLocaleTimeString(LOCALE())} · ${u.coleccion.length} carta(s)`;
    } catch (e) {
      sucio = true; // al volver la conexión se manda todo
      marcar(false);
      const nueva = !e.codigo && await buscarPC();
      if (nueva && nueva !== limpiar(leer('syncDir', ''))) {
        guardar('syncDir', nueva); if ($('#aj-sync-dir')) $('#aj-sync-dir').value = nueva;
        otraVez = true; // reintentar con la dirección nueva
      } else {
        if (info) info.textContent = `✗ No se pudo conectar con el PC (${e.message}). ¿Mismo WiFi y servidor abierto?`;
        if (manual) alert(`No se pudo sincronizar: ${e.message}`);
      }
    } finally {
      enCurso = false;
      if (otraVez) { otraVez = false; setTimeout(sincronizar, 300); }
    }
  }
  window.sincronizar = sincronizar;
  window.programarSync = () => { sucio = true; clearTimeout(tGuardar); tGuardar = setTimeout(sincronizar, 1500); };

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
      ultimaBusqueda = 0; sucio = true; sincronizar(true);
    });
  }
})();
