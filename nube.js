// Hace de servidor para static/index.html: responde a las mismas rutas /api/… con los datos de Supabase.
// Necesita antes config.js (NUBE_CONFIG = {url, clave}, ambas públicas) y logica.js.
window.nube = (() => {
  'use strict';
  const { url: BASE, clave } = window.NUBE_CONFIG, L = window.Logica || Logica;
  const SIN_RED = { ok: false, error: 'No hay conexión a internet. Inténtalo de nuevo cuando la tengas.', parada: true };
  const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio o modo privado */ } };
  const leer = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const local = ms => { const d = new Date(ms); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 19); };
  const hora = t => t ? local(Date.parse(t)) : null; // de la nube (UTC) a hora local sin zona, como en el PC
  const ahora = () => local(Date.now());
  class Fallo extends Error { constructor(m, codigo) { super(m); this.codigo = codigo; } }

  // ---- sesión
  let sesion = leer('milista.sesion'), entrando = null, renovando = null;
  const ponerSesion = s => { sesion = s; guardar('milista.sesion', s); };
  async function pedirClave(tipo, cuerpo) {
    const r = await fetch(`${BASE}/auth/v1/token?grant_type=${tipo}`, { method: 'POST', headers: { apikey: clave, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Fallo(j.msg || j.error_description || 'No se pudo entrar', r.status);
    ponerSesion({ token: j.access_token, renovar: j.refresh_token, caduca: Date.now() + j.expires_in * 1000, usuario: j.user.id, correo: j.user.email });
  }
  function entrar() { // pantalla de acceso: no se cierra hasta que se entra
    return entrando ||= new Promise(listo => {
      const d = document.createElement('div');
      d.id = 'entrar';
      d.innerHTML = `<form><h1>Mi Lista</h1><label for="n_correo">Correo</label><input id="n_correo" type="email" autocomplete="username" required>
        <label for="n_clave">Contraseña</label><input id="n_clave" type="password" autocomplete="current-password" required>
        <div class="err" role="alert"></div><button type="submit">Entrar</button></form>`;
      const f = d.firstChild, err = d.querySelector('.err'), resto = document.querySelector('.wrap');
      f.onsubmit = async e => {
        e.preventDefault(); const b = f.querySelector('button'); b.disabled = true; err.textContent = '';
        try {
          await pedirClave('password', { email: f.n_correo.value.trim(), password: f.n_clave.value });
          d.remove(); resto.inert = false; entrando = null; listo();
        } catch (x) {
          err.textContent = !(x instanceof Fallo) ? 'No hay conexión a internet.' : x.codigo === 429 ? 'Demasiados intentos. Espera unos minutos.' : 'El correo o la contraseña no son correctos.';
          f.n_clave.focus();
        }
        b.disabled = false;
      };
      resto.inert = true; document.body.append(d); f.n_correo.focus();
    });
  }
  async function renovar(usado) {
    const otra = leer('milista.sesion'); // quizá otra pestaña ya la renovó
    if (otra && otra.token !== usado && otra.caduca > Date.now() + 6e4) { sesion = otra; return; }
    try { await pedirClave('refresh_token', { refresh_token: sesion.renovar }); }
    catch (x) { if (x instanceof Fallo && x.codigo < 500 && x.codigo !== 429) ponerSesion(null); else throw x; }
  }
  async function token() {
    while (true) {
      if (!sesion) await entrar();
      if (sesion.caduca > Date.now() + 6e4) return sesion.token;
      await (renovando ||= renovar(sesion.token).finally(() => { renovando = null; }));
    }
  }
  function salir() {
    if (sesion) fetch(`${BASE}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: clave, Authorization: 'Bearer ' + sesion.token } }).catch(() => {});
    ponerSesion(null); guardar('milista.datos', null); guardar('milista.borrar', null); location.reload();
  }

  // ---- base de datos
  async function rest(ruta, metodo = 'GET', cuerpo, reintento) {
    const t = sesion && sesion.caduca > Date.now() + 6e4 ? sesion.token : await token();
    const r = await fetch(`${BASE}/rest/v1/${ruta}`, { method: metodo, keepalive: metodo === 'DELETE', headers: { apikey: clave, Authorization: 'Bearer ' + t,
      'Content-Type': 'application/json', ...(metodo === 'GET' ? {} : { Prefer: 'return=representation' }) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    if (r.status === 401 && !reintento) { if (sesion?.token === t) sesion.caduca = 0; return rest(ruta, metodo, cuerpo, true); }
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch { /* respuesta rara: se trata como error */ }
    if (!r.ok) throw new Fallo(j?.code === '23505' ? 'Ese enlace ya está en tu lista' : j?.code?.startsWith('23') || j?.code?.startsWith('22') ? 'Hay un dato no válido. Revísalo e inténtalo de nuevo.' : 'No se pudo guardar o leer. Inténtalo de nuevo.', j?.code || r.status);
    return j;
  }
  async function todo(tabla, desde = 0) { // por páginas: Supabase da como mucho 1.000 filas cada vez
    const filas = [];
    while (true) {
      const p = await rest(`${tabla}?select=*&id=gt.${desde}&order=id&limit=1000`);
      filas.push(...p);
      if (p.length < 1000) return filas;
      desde = p.at(-1).id;
    }
  }
  async function borrarPendientes() {
    const l = leer('milista.borrar') || [];
    if (!l.length) return;
    await rest(`items?id=in.(${l.map(Number).join(',')})`, 'DELETE');
    guardar('milista.borrar', null);
  }
  let T = null; // copia en memoria de tu lista
  async function cargar() {
    await token();
    await borrarPendientes();
    const u = sesion.usuario, previo = T?.u === u ? T : (d => d?.u === u ? d : null)(leer('milista.datos'));
    const viejos = previo?.prices || []; // el historial no cambia: solo se piden las lecturas nuevas
    const [items, sources, projects, purchases, nuevos] = await Promise.all([todo('items'), todo('sources'), todo('projects'), todo('purchases'), todo('prices', viejos.at(-1)?.id || 0)]);
    const vivas = new Set(sources.map(s => s.id));
    for (const s of sources) { s.last_ok = hora(s.last_ok); s.first_error_at = hora(s.first_error_at); }
    const prices = [...viejos, ...nuevos.map(({ user_id, ...p }) => ({ ...p, ts: hora(p.ts) }))].filter(p => vivas.has(p.source_id));
    T = { u, items, sources, projects, purchases, prices };
    guardar('milista.datos', T);
    return T;
  }
  const fuentesDe = i => T.sources.filter(s => s.item_id === i);
  const preciosDe = i => T.prices.filter(p => p.item_id === i).sort((a, b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id);
  const ficha = (i, graf) => L.producto(i, fuentesDe(i.id), preciosDe(i.id), ahora(), graf);
  function lista() {
    const items = [...T.items].sort((a, b) => b.id - a.id).map(i => ficha(i));
    const projects = T.projects.map(p => {
      const its = items.filter(i => i.project_id === p.id);
      return { ...p, ...L.resumen(its, p.build || p.answers?.mode), count: its.length };
    });
    return { items, projects, events: L.eventos(ahora().slice(0, 10)).slice(0, 4).map(e => ({ date: L.iso(e[0]), name: e[1] })), notify: false, weekly_notify: false,
      aviso_menu: `Has entrado como ${sesion?.correo || ''}.` };
  }

  // ---- escrituras
  const POR_DEFECTO = { notes: '', category: '', priority: 2, qty: 1 };
  const conDefecto = v => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x ?? POR_DEFECTO[k] ?? null]));
  const uno = (l, m) => { if (!l?.length) throw new Fallo(m); return l[0]; };
  const buscar = (tabla, id, m) => { const x = T[tabla].find(f => f.id === Number(id)); if (!x) throw new Fallo(m); return x; };
  const leerPronto = (url, item_id) => rest('lecturas', 'POST', { url, item_id }).catch(() => {}); // si falla, se leerá en la próxima pasada
  async function nuevaTienda(item, b) {
    const av = L.avisoEnlace(b.url || ''); if (av) throw Error(av);
    const s = uno(await rest('sources', 'POST', { item_id: item.id, url: b.url, store: L.tiendaDe(b.url), ...L.validarCondiciones(b) }), 'No se pudo guardar la tienda.');
    if (!item.url) await rest(`items?id=eq.${item.id}`, 'PATCH', { url: s.url, store: s.store });
    leerPronto(b.url, item.id);
    return { ok: true, pendiente: true };
  }
  async function trasCompras(item) {
    const cs = await rest(`purchases?select=*&item_id=eq.${item.id}`);
    await rest(`items?id=eq.${item.id}`, 'PATCH', L.estadoTrasCompras(item, cs));
  }

  const RUTAS = [
    ['GET', /^items$/, async () => { await cargar(); return lista(); }],
    ['POST', /^items$/, async (_, b) => {
      const url = (b.url || '').trim(), { status, image, ...v } = L.validarProducto(b);
      if (!url && !v.name) throw Error('Pega un enlace o escribe al menos un nombre');
      const av = url && L.avisoEnlace(url); if (av) throw Error(av);
      const store = url ? L.tiendaDe(url) : null;
      const it = uno(await rest('items', 'POST', { ...conDefecto(v), name: v.name || L.nombreDeEnlace(url) || store, target_price: v.target_price || null, url: url || null, store }), 'No se pudo guardar.');
      if (url) {
        try { await rest('sources', 'POST', { item_id: it.id, url, store }); } catch (e) { await rest(`items?id=eq.${it.id}`, 'DELETE'); throw e; }
        leerPronto(url, it.id);
      }
      return { ok: true, pendiente: !!url, item: { id: it.id, name: it.name, store } };
    }],
    ['PATCH', /^items\/(\d+)$/, async ([i], b) => {
      const v = L.validarProducto(b);
      if ('name' in v && !v.name) throw Error('Ponle un nombre.');
      if ('target_price' in v || 'status' in v) v.last_label = null;
      uno(await rest(`items?id=eq.${i}`, 'PATCH', conDefecto(v)), 'Producto no encontrado.');
      return { ok: true };
    }],
    ['DELETE', /^items\/(\d+)$/, async ([i]) => {
      // Si se cierra la app a medias, se termina de borrar al volver a abrirla.
      guardar('milista.borrar', [...new Set([...(leer('milista.borrar') || []), i])]);
      await borrarPendientes(); return { ok: true };
    }],
    ['GET', /^items\/(\d+)\/history$/, async ([i]) => ficha(buscar('items', i, 'Producto no encontrado.'), true)],
    ['GET', /^items\/(\d+)\/search$/, async ([i]) => L.buscadores(buscar('items', i, 'Producto no encontrado.').name || '')],
    ['GET', /^items\/(\d+)\/purchases$/, async ([i]) => ({ purchases: T.purchases.filter(p => p.item_id === Number(i))
      .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id).map(p => ({ ...p, estimated_savings: L.ahorro(p.reference_price, p.price) })) })],
    ['POST', /^items\/(\d+)\/purchases$/, async ([i], b) => {
      await cargar();
      const it = { ...buscar('items', i, 'Producto no encontrado.') }, c = L.validarCompra(b, ahora().slice(0, 10));
      if (!T.purchases.some(p => p.item_id === it.id)) { // recordar cómo estaba, por si luego se borra la compra
        Object.assign(it, { prior_date: it.last_bought, prior_price: it.bought_price, prior_status: it.status });
        await rest(`items?id=eq.${i}`, 'PATCH', { prior_date: it.prior_date, prior_price: it.prior_price, prior_status: it.prior_status });
      }
      const n = uno(await rest('purchases', 'POST', { item_id: it.id, ...c, reference_price: L.referencia(fuentesDe(it.id), preciosDe(it.id), c.date) }), 'No se pudo guardar.');
      await trasCompras(it);
      return { ok: true, id: n.id };
    }],
    ['DELETE', /^items\/(\d+)\/purchases\/(\d+)$/, async ([i, p]) => {
      uno(await rest(`purchases?id=eq.${p}&item_id=eq.${i}`, 'DELETE'), 'Compra no encontrada.');
      await trasCompras(uno(await rest(`items?select=*&id=eq.${i}`), 'Producto no encontrado.'));
      return { ok: true };
    }],
    ['POST', /^items\/(\d+)\/matches\/check$/, async (_, b) => {
      const av = L.avisoEnlace(b.url || ''); if (av) throw Error(av);
      return { matches: false, different: false, read: false, luego: true, gtin: null, price: null, name: L.nombreDeEnlace(b.url) };
    }],
    ['POST', /^items\/(\d+)\/(?:matches\/confirm|sources)$/, async ([i], b) => nuevaTienda(buscar('items', i, 'Producto no encontrado.'), b)],
    ['PATCH', /^sources\/(\d+)$/, async ([s], b) => {
      const f = buscar('sources', s, 'Tienda no encontrada.'), v = L.validarCondiciones({ ...f, ...b });
      uno(await rest(`sources?id=eq.${s}`, 'PATCH', v), 'Tienda no encontrada.');
      return { ok: true };
    }],
    ['DELETE', /^sources\/(\d+)$/, async ([s]) => {
      const f = buscar('sources', s, 'Tienda no encontrada.'), it = buscar('items', f.item_id, 'Producto no encontrado.');
      await rest(`sources?id=eq.${s}`, 'DELETE');
      if (it.url === f.url) {
        const otra = fuentesDe(it.id).find(x => x.id !== f.id);
        await rest(`items?id=eq.${it.id}`, 'PATCH', { url: otra?.url ?? null, store: otra?.store ?? null });
      }
      return { ok: true };
    }],
    ['POST', /^projects$/, async (_, b) => {
      const v = L.validarProyecto(b);
      return { ok: true, id: uno(await rest('projects', 'POST', { name: v.name, budget: v.budget || null }), 'No se pudo guardar.').id };
    }],
    ['PATCH', /^projects\/(\d+)$/, async ([p], b) => { uno(await rest(`projects?id=eq.${p}`, 'PATCH', L.validarProyecto(b)), 'Proyecto no encontrado.'); return { ok: true }; }],
    ['DELETE', /^projects\/(\d+)$/, async ([p]) => { await rest(`projects?id=eq.${p}`, 'DELETE'); return { ok: true }; }],
    ['GET', /^projects\/(\d+)\/assistant$/, async ([p]) => { await cargar(); return planDe(p); }],
    ['POST', /^projects\/(\d+)\/assistant$/, async ([p], b) => {
      const answers = L.limpiarRespuestas(b);
      await rest(`projects?id=eq.${p}`, 'PATCH', { answers, budget: answers.budget, ...(answers.mode === 'both' ? {} : { build: answers.mode }) });
      await cargar(); return planDe(p);
    }],
    ['POST', /^projects\/(\d+)\/assistant\/apply$/, async ([p]) => {
      await cargar();
      const { plan } = planDe(p); if (!plan) throw Error('Primero calcula el plan con el asistente');
      const tengo = {}; let created = 0, updated = 0;
      for (const i of T.items.filter(x => x.project_id === Number(p))) { const r = i.role || L.papel(i.name); if (r && !tengo[r]) tengo[r] = i; }
      for (const t of plan.targets) {
        const i = tengo[t.role], v = {};
        if (!i) {
          await rest('items', 'POST', { name: t.label, category: 'PC gamer', project_id: Number(p), role: t.role, target_price: t.amount,
            notes: 'Creado por el asistente con el presupuesto sugerido como precio objetivo. Pega el enlace del que elijas.' });
          created++; continue;
        }
        if (!i.role) v.role = t.role;
        if (i.target_price !== t.amount) { v.target_price = t.amount; updated++; }
        if (Object.keys(v).length) await rest(`items?id=eq.${i.id}`, 'PATCH', v);
      }
      return { ok: true, created, updated };
    }],
    ['GET', /^llm\/status$/, async () => ({ enabled: false, hint: 'La IA solo está disponible en la versión del PC.' })],
    ['POST', /^refresh$/, async () => {
      await cargar();
      const en = new Set((await rest('lecturas?select=url&estado=in.(pendiente,leyendo)')).map(x => x.url)), f = T.sources.filter(s => !en.has(s.url));
      if (f.length) await rest('lecturas', 'POST', f.map(s => ({ url: s.url, item_id: s.item_id })));
      return { ok: true, running: false, done: 0, total: T.sources.length, failed: [], pedido: true };
    }],
    ['POST', /^import$/, async (_, b) => { await rest('rpc/importar', 'POST', { d: aNube(b) }); T = null; guardar('milista.datos', null); return { ok: true }; }],
  ];
  function planDe(p) {
    const pr = buscar('projects', p, 'No existe ese proyecto');
    return { answers: pr.answers, plan: pr.answers ? L.plan(pr.answers, T.items.filter(i => i.project_id === pr.id).map(i => ficha(i)), pr.build) : null };
  }

  // ---- copias: el mismo archivo sirve para el PC y para la nube
  const utc = t => t ? new Date(t).toISOString() : null;
  function aNube(b) {
    if (!['items', 'sources', 'prices', 'projects'].every(k => Array.isArray(b?.[k]))) throw Error('El archivo no es una copia válida');
    return { projects: b.projects.map(p => ({ ...p, created: utc(p.created), answers: typeof p.answers === 'string' ? JSON.parse(p.answers) : p.answers })),
      items: b.items.map(i => ({ ...i, created: utc(i.created) })), purchases: b.purchases || [],
      sources: b.sources.map(s => ({ ...s, last_ok: utc(s.last_ok), first_error_at: utc(s.first_error_at) })), prices: b.prices.map(p => ({ ...p, ts: utc(p.ts) })) };
  }
  function dePc() {
    const limpio = l => l.map(({ user_id, ...x }) => ({ ...x, ...('created' in x ? { created: hora(x.created) } : {}) }));
    return { items: limpio(T.items), sources: limpio(T.sources), purchases: limpio(T.purchases), prices: T.prices.map(p => ({ ...p, in_stock: p.in_stock ? 1 : 0 })),
      projects: limpio(T.projects).map(p => ({ ...p, answers: p.answers ? JSON.stringify(p.answers) : null })), exported: ahora() };
  }
  async function descargar(tipo) {
    await cargar();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(tipo === 'csv' ? new Blob([L.csv(T.items, T.purchases)], { type: 'text/csv' }) : new Blob([JSON.stringify(dePc())], { type: 'application/json' }));
    a.download = tipo === 'csv' ? 'mi-lista-compras.csv' : 'milista-backup.json';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  async function nube(u, metodo = 'GET', cuerpo) {
    const ruta = u.replace(/^\/api\//, ''), r = RUTAS.find(([m, x]) => m === metodo && x.test(ruta));
    if (!r) return { ok: false, error: 'Esto no está disponible en esta versión.' };
    try {
      if (!T && r[1].source !== '^items$' && metodo !== 'DELETE') await cargar();
      const j = await r[2](ruta.match(r[1]).slice(1), cuerpo || {});
      return Array.isArray(j) ? j : { ok: true, ...j };
    } catch (e) {
      if (e instanceof TypeError && /fetch|network|load/i.test(e.message)) { // sin conexión: se enseña lo último visto
        const d = ruta === 'items' && metodo === 'GET' ? T || leer('milista.datos') : null;
        if (d && d.u === sesion?.usuario) { T = d; return { ok: true, ...lista(), guardado: true }; }
        return SIN_RED;
      }
      if (e instanceof TypeError || e instanceof ReferenceError) { console.error(e); return { ok: false, error: 'Algo ha fallado. Inténtalo de nuevo.' }; }
      return { ok: false, error: e.message };
    }
  }
  return Object.assign(nube, { descargar, salir });
})();
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('m_test').remove();
  const b = document.createElement('button');
  b.className = 'ghost'; b.id = 'm_salir'; b.textContent = 'Cerrar sesión'; b.onclick = () => window.nube.salir();
  document.getElementById('m_close').before(b);
});
