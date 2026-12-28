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
  const cortado = e => e?.name === 'TimeoutError' || (e instanceof TypeError && /fetch|network|load/i.test(e.message));
  const caido = e => cortado(e) || (e instanceof Fallo && e.codigo >= 500);
  const abrirVentana = HTMLDialogElement.prototype.showModal; // el original: index.html lo cambia después
  class Fallo extends Error { constructor(m, codigo) { super(m); this.codigo = codigo; } }

  // ---- sesión
  let sesion = leer('milista.sesion'), entrando = null, renovando = null;
  const ponerSesion = s => { sesion = s; guardar('milista.sesion', s); };
  async function auth(ruta, metodo, cuerpo, t) {
    const r = await fetch(`${BASE}/auth/v1/${ruta}`, { method: metodo, signal: AbortSignal.timeout(20000), headers: { apikey: clave, 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: JSON.stringify(cuerpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Fallo(j.msg || j.error_description || 'No se pudo entrar', r.status), { motivo: j.error_code });
    return j;
  }
  const abrir = (j, u) => ponerSesion({ token: j.access_token, renovar: j.refresh_token, caduca: Date.now() + j.expires_in * 1000, usuario: u.id, correo: u.email });
  async function pedirClave(tipo, cuerpo) { const j = await auth('token?grant_type=' + tipo, 'POST', cuerpo); abrir(j, j.user); }

  // Vuelta desde el enlace del correo «He olvidado la contraseña»: los datos vienen tras la almohadilla y se borran de la dirección.
  let vuelta = new URLSearchParams(location.hash.slice(1));
  vuelta = vuelta.get('error_code') || (vuelta.get('type') === 'recovery' && vuelta.get('access_token')) ? Object.fromEntries(vuelta) : null;
  if (vuelta) history.replaceState(null, '', location.pathname);

  function entrar() { // pantalla de acceso: no se cierra hasta que se entra
    return entrando ||= new Promise(listo => {
      const d = document.createElement('dialog'), resto = document.querySelector('.wrap');
      let correo = '';
      d.id = 'entrar';
      const pintar = (html, foco, enviar) => {
        d.innerHTML = `<form><h1>Mi Lista</h1>${html}</form>`;
        const f = d.firstChild, err = d.querySelector('.err');
        f.onsubmit = async e => {
          e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true; err.textContent = '';
          try { await enviar(f); }
          catch (x) { err.textContent = !(x instanceof Fallo) ? 'No hay conexión a internet.' : x.codigo >= 500 ? 'El servicio no responde ahora. Prueba en unos minutos.' : x.codigo === 429 ? 'Demasiados intentos. Espera un rato y vuelve a probar.' : x.texto || x.message; }
          b.disabled = false;
        };
        f[foco].focus();
        return f;
      };
      const casillaCorreo = '<label for="n_correo">Correo</label><input id="n_correo" type="email" autocomplete="username" required>';
      let dentro = false;
      const fin = () => { dentro = true; d.close(); d.remove(); resto.inert = false; entrando = null; listo(); };
      const cambiar = (x, texto) => { if (x instanceof Fallo) x.texto = texto; throw x; };
      function acceso(aviso = '') {
        const f = pintar(`${casillaCorreo}<label for="n_clave">Contraseña</label><input id="n_clave" type="password" autocomplete="current-password" required>
          <div class="err" role="alert"></div><button type="submit">Entrar</button><button type="button" id="n_olvido">He olvidado la contraseña</button>`, 'n_correo', async f => {
          await pedirClave('password', { email: f.n_correo.value.trim(), password: f.n_clave.value })
            .catch(x => { f.n_clave.focus(); cambiar(x, 'El correo o la contraseña no son correctos.'); });
          fin();
        });
        f.n_correo.value = correo; d.querySelector('.err').textContent = aviso;
        f.n_olvido.onclick = () => { correo = f.n_correo.value.trim(); olvido(); };
      }
      function olvido() {
        const f = pintar(`<p>Te mandaré un enlace para poner una contraseña nueva.</p>${casillaCorreo}
          <div class="err" role="alert"></div><button type="submit">Enviar enlace</button><button type="button" id="n_volver">Volver</button>`, 'n_correo', async f => {
          correo = f.n_correo.value.trim();
          await auth('recover?redirect_to=' + encodeURIComponent(location.origin + location.pathname), 'POST', { email: correo })
            .catch(x => cambiar(x, 'No se pudo enviar el correo. Inténtalo más tarde.'));
          pintar(`<p role="status">Si ese correo tiene cuenta, te llegará un enlace en unos minutos. Mira también en spam.</p>
            <div class="err" role="alert"></div><button type="submit">Volver</button>`, 0, async () => acceso());
        });
        f.n_correo.value = correo; f.n_volver.onclick = () => acceso();
      }
      function nueva(v) {
        pintar(`<label for="n_nueva">Contraseña nueva</label><input id="n_nueva" type="password" autocomplete="new-password" minlength="8" required>
          <label for="n_otra">Repítela</label><input id="n_otra" type="password" autocomplete="new-password" minlength="8" required>
          <div class="err" role="alert"></div><button type="submit">Guardar y entrar</button>`, 'n_nueva', async f => {
          if (f.n_nueva.value !== f.n_otra.value) throw new Fallo('Las dos contraseñas no coinciden.');
          let u;
          try { u = await auth('user', 'PUT', { password: f.n_nueva.value }, v.access_token); }
          catch (x) {
            if (x.codigo === 401 || x.codigo === 403) return acceso(CADUCADO);
            cambiar(x, x.motivo === 'same_password' ? 'Esa es la que ya tenías. Escribe otra o vuelve a entrar con ella.' : 'Esa contraseña no vale. Prueba con una más larga.');
          }
          abrir({ ...v, expires_in: Number(v.expires_in) || 0 }, u); fin();
        });
      }
      const CADUCADO = 'Ese enlace ha caducado o ya se usó. Pide otro.', v = vuelta; vuelta = null;
      resto.inert = true; document.body.append(d);
      // Ventana de verdad: así queda por encima de «Editar» si la sesión caduca a medias, y no se pierde lo escrito.
      d.setAttribute('aria-label', 'Entrar en Mi Lista');
      d.addEventListener('cancel', e => e.preventDefault());
      d.addEventListener('close', () => { if (!dentro) abrirVentana.call(d); });
      abrirVentana.call(d);
      if (v?.access_token) nueva(v); else acceso(v ? CADUCADO : '');
    });
  }
  // Cada llave de renovación vale una vez: con varias pestañas se usa siempre la última guardada, y de una en una.
  const renovar = usado => navigator.locks ? navigator.locks.request('milista.renovar', () => renovarYa(usado)) : renovarYa(usado);
  async function renovarYa(usado) {
    const otra = leer('milista.sesion');
    if (otra) sesion = otra;
    if (sesion.token !== usado && sesion.caduca > Date.now() + 6e4) return;
    const llave = sesion.renovar;
    try { await pedirClave('refresh_token', { refresh_token: llave }); }
    catch (x) {
      if (!(x instanceof Fallo) || x.codigo >= 500 || x.codigo === 429) throw x;
      const ya = leer('milista.sesion');
      if (ya && ya.renovar !== llave) sesion = ya; else ponerSesion(null);
    }
  }
  async function token() {
    while (true) {
      if (!sesion || vuelta?.access_token) await entrar();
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
    const r = await fetch(`${BASE}/rest/v1/${ruta}`, { method: metodo, keepalive: metodo === 'DELETE', signal: AbortSignal.timeout(metodo === 'GET' ? 20000 : 60000), headers: { apikey: clave, Authorization: 'Bearer ' + t,
      'Content-Type': 'application/json', ...(metodo === 'GET' ? {} : { Prefer: 'return=representation' }) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    if (r.status === 401 && !reintento) { if (sesion?.token === t) sesion.caduca = 0; return rest(ruta, metodo, cuerpo, true); }
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch { /* respuesta rara: se trata como error */ }
    if (!r.ok) throw new Fallo(j?.code === '23505' ? 'Ese enlace ya está en tu lista' : j?.code?.startsWith('23') || j?.code?.startsWith('22') ? 'Hay un dato no válido. Revísalo e inténtalo de nuevo.' : 'No se pudo guardar o leer. Inténtalo de nuevo.', r.status >= 500 ? r.status : j?.code || r.status);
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
  const aplazable = e => caido(e) || [401, 408, 429].includes(e?.codigo);
  async function borrarPendientes() {
    const l = leer('milista.borrar') || [];
    if (!l.length) return;
    const quitar = () => { const quedan = (leer('milista.borrar') || []).filter(i => !l.includes(i)); guardar('milista.borrar', quedan.length ? quedan : null); };
    try { await rest(`items?id=in.(${l.map(Number).join(',')})`, 'DELETE'); }
    catch (e) { if (!aplazable(e)) quitar(); throw e; } // rechazado del todo: no se insiste y se dice
    quitar();
  }
  let T = null; // copia en memoria de tu lista
  async function cargar() {
    await token();
    await borrarPendientes().catch(() => {}); // lo que quede pendiente no se enseña y se reintenta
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
    const fuera = new Set((leer('milista.borrar') || []).map(Number)); // quitados que aún no se han podido borrar
    const items = T.items.filter(i => !fuera.has(i.id)).sort((a, b) => b.id - a.id).map(i => ficha(i));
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
    return { ok: true, pendiente: true, sinLector: sinLector(b.url) };
  }
  const sinLector = url => /(^|\.)pccomponentes\.com$/.test(L.tiendaDe(url));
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
      let it, nuevo = true;
      try { it = uno(await rest('items', 'POST', { ...conDefecto(v), name: v.name || L.nombreDeEnlace(url) || store, target_price: v.target_price || null, url: url || null, store }), 'No se pudo guardar.'); }
      catch (e) { // un alta anterior se quedó a medias (producto guardado, tienda no): se completa
        if (e.codigo !== '23505') throw e;
        nuevo = false; await cargar(); it = T.items.find(i => i.url === url && !fuentesDe(i.id).length); if (!it) throw e;
      }
      if (url) {
        try { await rest('sources', 'POST', { item_id: it.id, url, store }); } catch (e) { if (nuevo) await rest(`items?id=eq.${it.id}`, 'DELETE').catch(() => {}); throw e; }
        leerPronto(url, it.id);
      }
      return { ok: true, pendiente: !!url, sinLector: !!url && sinLector(url), item: { id: it.id, name: it.name, store } };
    }],
    ['PATCH', /^items\/(\d+)$/, async ([i], b) => {
      const v = L.validarProducto(b);
      if ('name' in v && !v.name) throw Error('Ponle un nombre.');
      if ('target_price' in v) v.target_price ||= null; // objetivo 0 = sin objetivo
      if ('target_price' in v || 'status' in v) v.last_label = null;
      uno(await rest(`items?id=eq.${i}`, 'PATCH', conDefecto(v)), 'Producto no encontrado.');
      return { ok: true };
    }],
    ['DELETE', /^items\/(\d+)$/, async ([i]) => {
      // Si se cierra la app a medias, se termina de borrar al volver a abrirla.
      guardar('milista.borrar', [...new Set([...(leer('milista.borrar') || []), i])]);
      try { await borrarPendientes(); } catch (e) { if (!aplazable(e)) throw e; } // sin red: no se enseña y se borra al volver
      return { ok: true };
    }],
    ['GET', /^items\/(\d+)\/history$/, async ([i]) => ficha(buscar('items', i, 'Producto no encontrado.'), true)],
    ['GET', /^items\/(\d+)\/search$/, async ([i]) => L.buscadores(buscar('items', i, 'Producto no encontrado.').name || '')],
    ['GET', /^items\/(\d+)\/purchases$/, async ([i]) => ({ purchases: T.purchases.filter(p => p.item_id === Number(i))
      .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id).map(p => ({ ...p, estimated_savings: L.ahorro(p.reference_price, p.price) })) })],
    ['POST', /^items\/(\d+)\/purchases$/, async ([i], b) => {
      await cargar();
      const it = { ...buscar('items', i, 'Producto no encontrado.') }, c = L.validarCompra(b, ahora().slice(0, 10));
      const suyas = T.purchases.filter(p => p.item_id === it.id);
      if (!suyas.length) { // recordar cómo estaba, por si luego se borra la compra
        const antes = { prior_date: it.last_bought, prior_price: it.bought_price, prior_status: it.status };
        Object.assign(it, antes);
        await rest(`items?id=eq.${i}`, 'PATCH', antes);
      }
      // Si la vez anterior se guardó la compra pero no llegó a cambiar la ficha, repetir solo termina lo que faltaba.
      const aMedias = suyas.length && Object.entries(L.estadoTrasCompras(it, suyas)).some(([k, x]) => it[k] !== x);
      const n = (aMedias && suyas.find(p => ['date', 'price', 'store', 'note'].every(k => p[k] === c[k])))
        || uno(await rest('purchases', 'POST', { item_id: it.id, ...c, reference_price: L.referencia(fuentesDe(it.id), preciosDe(it.id), c.date) }), 'No se pudo guardar.');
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
  const utc = t => {
    if (!t) return null;
    if (Number.isNaN(Date.parse(t))) throw Error('La copia está dañada: hay una fecha que no se entiende.');
    return new Date(t).toISOString();
  };
  function aNube(b) {
    if (!['items', 'sources', 'prices', 'projects'].every(k => Array.isArray(b?.[k]))) throw Error('Ese archivo no es una copia de Mi Lista.');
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

  function previo() { // lo último guardado en este aparato, para no abrir en blanco
    const d = T || leer('milista.datos');
    if (!d || d.u !== sesion?.usuario) return null;
    T = d; return lista();
  }
  async function nube(u, metodo = 'GET', cuerpo) {
    const ruta = u.replace(/^\/api\//, ''), r = RUTAS.find(([m, x]) => m === metodo && x.test(ruta));
    if (!r) return { ok: false, error: 'Esto no está disponible en esta versión.' };
    try {
      if (!T && r[1].source !== '^items$' && metodo !== 'DELETE') await cargar();
      const j = await r[2](ruta.match(r[1]).slice(1), cuerpo || {});
      return Array.isArray(j) ? j : { ok: true, ...j };
    } catch (e) {
      if (caido(e)) { // sin conexión o servicio caído: se enseña lo último visto
        const d = ruta === 'items' && metodo === 'GET' ? previo() : null;
        return d ? { ok: true, ...d, guardado: true } : cortado(e) ? SIN_RED : { ok: false, error: 'El servicio no responde ahora. Prueba en unos minutos.' };
      }
      if (e instanceof TypeError || e instanceof ReferenceError) { console.error(e); return { ok: false, error: 'Algo ha fallado. Inténtalo de nuevo.' }; }
      return { ok: false, error: e.message };
    }
  }
  return Object.assign(nube, { descargar, salir, previo: () => { try { const p = previo(); T = null; return p; } catch { return null; } } });
})();
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('m_test').remove();
  const b = document.createElement('button');
  b.className = 'ghost'; b.id = 'm_salir'; b.textContent = 'Cerrar sesión'; b.onclick = () => { if (confirm('¿Cerrar sesión en este aparato? Tu lista sigue guardada en la nube.')) window.nube.salir(); };
  document.getElementById('m_close').before(b);
});
