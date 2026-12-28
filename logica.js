// Cálculos de Mi Lista para la versión en la nube. Es la traducción de verdict.py, condiciones.py, grafica.py,
// compras.py, assistant.py, validacion.py y item_json (app.py): tests/test_nube.py comprueba que dan lo mismo.
// Sin red ni reloj propio: la fecha de hoy ("AAAA-MM-DD") siempre llega como dato.
const Logica = (() => {
  'use strict';
  const COMPRAR = ['COMPRAR YA', 'BUEN PRECIO'];

  // ---- números y fechas, con el mismo redondeo que Python
  function redondeo(n, d = 0) {
    const s = Math.abs(n), f = 10 ** d;
    let r;
    if (Number.isInteger(s * 2 ** (d + 1)) && (s * f) % 1 === 0.5) {
      const base = Math.floor(s * f);
      r = (base % 2 ? base + 1 : base) / f;
    } else r = Number(s.toFixed(d));
    return n < 0 && r ? -r : r;
  }
  const eur = n => {
    const [e, c] = Math.abs(redondeo(n, 2)).toFixed(2).split('.');
    return (n < 0 && redondeo(n, 2) ? '-' : '') + e.replace(/\B(?=(\d{3})+$)/g, '.') + ',' + c + ' €';
  };
  function suma(lista) { // suma compensada, como sum() de Python
    let t = 0, c = 0;
    for (const x of lista) { const s = t + x; c += Math.abs(t) >= Math.abs(x) ? (t - s) + x : (x - s) + t; t = s; }
    return t + c;
  }
  const mediana = l => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const dia = s => { // número de día, o null si no es una fecha
    const t = String(s || '').slice(0, 10);
    if (!/^\d{4}-\d\d-\d\d$/.test(t)) return null;
    const n = Date.parse(t + 'T00:00:00Z');
    return Number.isNaN(n) || new Date(n).toISOString().slice(0, 10) !== t ? null : n / 864e5;
  };
  const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const dm = n => iso(n).slice(8) + '/' + iso(n).slice(5, 7);
  const dmy = n => dm(n) + '/' + iso(n).slice(0, 4);
  const dias = n => n === 1 ? `${n} día` : `${n} días`;
  const queda = n => n <= 0 ? 'Se te ha acabado.' : `Se te acaba en ${dias(n)}.`;
  const minimo = (lista, clave) => lista.reduce((a, b) => clave(b) < clave(a) ? b : a);

  // ---- importes exactos (sin errores de coma flotante)
  const ESC = 12, UNO = 10n ** BigInt(ESC);
  function exacto(n) {
    let [m, e = '0'] = String(n).toLowerCase().split('e');
    const neg = m.startsWith('-'); if (neg) m = m.slice(1);
    let [a, b = ''] = m.split('.');
    const x = Number(e);
    if (x > 0) { b = b.padEnd(x, '0'); a += b.slice(0, x); b = b.slice(x); }
    if (x < 0) { a = a.padStart(-x + 1, '0'); b = a.slice(x) + b; a = a.slice(0, x); }
    const v = BigInt(a + b.slice(0, ESC).padEnd(ESC, '0'));
    return neg ? -v : v;
  }
  const centimos = (v, escala) => (v * 2n + escala / 100n) / (escala / 50n); // redondeo del 5 hacia arriba
  const CENT = UNO / 100n;

  // ---- envío y cupones
  const CAMPOS = ['shipping_cost', 'free_shipping_from', 'coupon_code', 'coupon_percent', 'coupon_fixed'];
  const NUMERO = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
  const aNumero = v => typeof v === 'number' ? v : typeof v === 'string' && NUMERO.test(v.trim()) ? Number(v) : NaN;
  function validarCondiciones(datos) {
    const r = {};
    for (const k of CAMPOS) {
      const v = datos[k];
      if (v == null || v === '') r[k] = null;
      else if (k === 'coupon_code') {
        if (typeof v !== 'string') throw Error('El código del cupón debe ser texto.');
        r[k] = v.trim() || null;
      } else {
        const n = aNumero(v);
        if (!Number.isFinite(n) || n < 0) throw Error('Introduce importes y porcentajes válidos, iguales o mayores que cero.');
        r[k] = n;
      }
    }
    if (r.coupon_percent !== null) {
      if (r.coupon_percent > 100) throw Error('El porcentaje debe estar entre 0 y 100.');
      if (r.coupon_fixed !== null) throw Error('Elige un porcentaje o un descuento fijo, solo uno.');
    }
    return r;
  }
  function calcular(precio, s) {
    const coste = s.shipping_cost ?? null, umbral = s.free_shipping_from ?? null;
    if (precio == null || !Number.isFinite(precio) || precio <= 0)
      return { final_price: null, shipping_known: coste !== null, shipping_applied: null, coupon_applied: null };
    const bruto = exacto(precio);
    let desc = s.coupon_percent != null ? centimos(bruto * exacto(s.coupon_percent) / 100n, UNO * UNO) * CENT
      : centimos(exacto(s.coupon_fixed || 0), UNO) * CENT;
    if (desc > bruto) desc = bruto;
    const neto = bruto - desc;
    const envio = umbral !== null && neto >= exacto(umbral) ? 0 : coste;
    return { final_price: Number(centimos(neto + exacto(envio || 0), UNO)) / 100, shipping_known: envio !== null,
      shipping_applied: envio, coupon_applied: Number(desc) / Number(UNO) };
  }

  // ---- veredicto
  function eventos(hoy) {
    const t = dia(hoy), y0 = Number(hoy.slice(0, 4)), ev = [];
    const f = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5;
    const semana = n => (n + 3) % 7; // lunes = 0
    const enesimo = (y, m, ds, n) => { const p = f(y, m, 1); return p + ((ds - semana(p)) % 7 + 7) % 7 + 7 * (n - 1); };
    for (const y of [y0, y0 + 1]) {
      const bf = enesimo(y, 11, 3, 4) + 1;
      ev.push([bf, 'Black Friday'], [bf + 3, 'Cyber Monday'], [f(y, 11, 11), 'Día del Soltero (11/11)'],
        [f(y, 1, 7), 'Rebajas de enero'], [f(y, 7, 1), 'Rebajas de verano'], [enesimo(y, 7, 1, 2), 'Prime Day (aprox.)']);
    }
    return ev.filter(e => e[0] >= t).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
  }
  function diasQuedan(it, hoy) {
    const lb = dia(it.last_bought);
    return lb === null || !it.supply_days ? null : Math.trunc(it.supply_days) - (dia(hoy) - lb);
  }
  function consejoApple(it, hoy) {
    const n = (it.name || '').toLowerCase(), m = Number(hoy.slice(5, 7));
    if (!['iphone', 'macbook', 'ipad', 'apple', 'airpods', 'imac', 'mac mini'].some(k => n.includes(k))) return null;
    if (m === 8 || m === 9) return 'Apple presenta sus novedades en septiembre: si no te corre prisa, suele compensar esperar a ver el modelo nuevo y la bajada del anterior.';
    if (m === 10 || m === 11) return 'Pasado el lanzamiento de otoño, el modelo anterior suele estar en su mejor precio del año (y Black Friday ayuda).';
    if (m <= 3) return 'En enero-marzo Apple y los distribuidores suelen tener poco movimiento de precio; el reacondicionado oficial es una opción a mirar.';
    return 'Hasta septiembre no suele haber cambios fuertes de precio; el descuento de estudiante o el reacondicionado oficial pueden ser mejores que esperar.';
  }
  function tope(it, hoy) {
    const t = dia(hoy), f = [], lim = dia(it.deadline);
    if (lim !== null && lim >= t) f.push(lim);
    const q = it.kind === 'recurring' ? diasQuedan(it, hoy) : null;
    if (q !== null && q >= 0) f.push(t + q);
    return f.length ? Math.min(...f) : null;
  }
  const hayStock = h => h.in_stock ?? true;

  const en = n => n === 0 ? 'hoy' : 'en ' + dias(n);
  function veredictoBase(it, h, hoy) {
    const t = dia(hoy), kind = it.kind || 'normal', objetivo = it.target_price, R = [];
    const V = (label, tone, reasons) => ({ label, tone, reasons });
    const limite = tope(it, hoy), ev0 = eventos(hoy)[0];
    const ev = ev0 && (limite === null || ev0[0] <= limite) ? ev0 : null, aEv = ev ? ev[0] - t : null;

    if (it.status === 'bought') {
      const pago = it.bought_price, d = dia(it.last_bought);
      const r = [pago || d !== null ? 'Lo compraste' + (pago ? ` por ${eur(pago)}` : '') + (d !== null ? ` el ${dmy(d)}` : '') + '.' : 'Marcado como comprado.'];
      if (pago && h.length) {
        const ya = h.at(-1).price;
        r.push(ya < pago ? `Ahora está en ${eur(ya)}, ${eur(pago - ya)} más barato de lo que pagaste (${eur(pago)}). Mira si la tienda ajusta precio o permite devolver.`
          : `Pagaste ${eur(pago)}; ahora cuesta ${eur(ya)}.${ya > pago ? ' Buena compra.' : ''}`);
      }
      return V('COMPRADO', 'gray', r);
    }
    if (!h.length && it.sources?.length && !it.sources.some(s => s.last_ok || s.last_error))
      return V('PENDIENTE', 'blue', ['Aún no he leído su precio: aparecerá en la próxima lectura.']);
    if (!h.length && it.sources?.length) return V('SIN VERIFICAR', 'gray', ['Ninguna tienda tiene un precio actual fiable.']);
    const sale = dia(it.release_date);
    if (!h.length) {
      if (sale !== null && sale >= t) return V('EN ESPERA', 'blue', [`Salida prevista el ${dmy(sale)} (${en(sale - t)}). Sin precio todavía.`]);
      const q = kind === 'recurring' ? diasQuedan(it, hoy) : null;
      if (q !== null && q <= 14) return V('SIN DATOS', 'gray', [queda(q) + ' Añade el enlace de una tienda para ver su precio.']);
      if (sale !== null) return V('SIN DATOS', 'gray', ['Ya debería haber salido: añade un enlace de tienda para seguir su precio.']);
      return V('SIN DATOS', 'gray', ['Sin precio todavía. Añade el enlace de una tienda para que lo siga.']);
    }

    const cur = h.at(-1), precio = cur.price;
    let precios = h.filter(hayStock).map(x => x.price);
    if (!precios.length) precios = h.map(x => x.price);
    const mn = Math.min(...precios), mx = Math.max(...precios), n = precios.length, media = suma(precios) / n;
    if (!hayStock(cur)) R.push('Ahora mismo no hay stock.');
    const lp = cur.list_price;
    if (lp && lp > precio) {
      const pct = redondeo((1 - precio / lp) * 100);
      if (mx && lp > 1.4 * mx && n >= 7) R.push(`Anuncia un ${pct} % de descuento sobre ${eur(lp)}, pero ese precio nunca aparece en tu historial (máximo ${eur(mx)} en ${n} días): descuento inflado.`);
      else if (mx && lp > 1.4 * mx) R.push(`Anuncia un ${pct} % de descuento sobre ${eur(lp)} (precio tachado sin verificar: con tan pocos días de historial aún no se puede saber si es real).`);
      else R.push(`Marca un ${pct} % de descuento sobre ${eur(lp)} (precio tachado: compara con tu historial).`);
    }
    if ((kind === 'launch' || kind === 'event') && sale !== null && sale >= t) R.push(`Fecha prevista: ${dmy(sale)} (${en(sale - t)}).`);
    if (kind === 'launch') { const c = consejoApple(it, hoy); if (c) R.push(c); }

    if (objetivo && precio <= objetivo) {
      if (n >= 5 && mn > 0 && precio > mn * 1.05)
        return V('BUEN PRECIO', 'green', [`Cuesta ${eur(precio)} y cumple tu objetivo de ${eur(objetivo)}, pero ha llegado a estar a ${eur(mn)}.`, ...R]);
      if (n >= 5 && objetivo > mx * 1.5) R.unshift(`Tu objetivo (${eur(objetivo)}) está muy por encima de lo que cuesta: bájalo para que el aviso te sirva.`);
      return V('COMPRAR YA', 'green', [`Cuesta ${eur(precio)}: ya ha llegado a tu objetivo de ${eur(objetivo)}.`, ...R]);
    }
    const pos = mx > mn ? (precio - mn) / (mx - mn) : 0;
    const datos = `En ${dias(n)} con datos: mínimo ${eur(mn)}, medio ${eur(media)}, máximo ${eur(mx)}.`;
    const bueno = n >= 3 && mx > mn && (precio <= mn * 1.03 || pos <= 0.25), conDatos = n >= 3 ? [datos] : [];

    const dl = dia(it.deadline);
    if (dl !== null) {
      const falta = dl - t;
      if (falta >= 0 && falta <= 7)
        return V('COMPRAR YA', 'green', [`Lo necesitas antes del ${dm(dl)} (${falta === 0 ? 'es hoy' : 'en ' + dias(falta)})${bueno ? ' y el precio es bueno: cómpralo ya.' : ': ya no merece la pena esperar.'}`, ...R]);
      if (falta < 0) R.push('La fecha límite que pusiste ya pasó.');
    }
    const q = kind === 'recurring' ? diasQuedan(it, hoy) : null;
    if (q !== null) {
      if (q <= 3) return V('COMPRAR YA', 'green', [queda(q) + (n >= 3 && pos >= 0.6 ? ' Está caro respecto a tu historial, pero conviene reponer ya.' : ''), ...R, ...conDatos]);
      if (q <= 14) {
        if (bueno || n < 3 || mx === mn) return V(bueno ? 'BUEN PRECIO' : 'COMPRAR YA', 'green', [bueno
          ? `Te quedan ${q} días de producto y el precio es bueno respecto a tu historial: buen momento para reponer.`
          : `Te quedan ${q} días de producto y ${n < 3 ? 'aún no hay historial para saber si esperar compensa: mejor reponer.' : 'el precio no ha cambiado desde que lo miro: esperar no compensa, mejor reponer.'}`, ...R, ...conDatos]);
        return V('ESPERAR', 'amber', [`Te quedan ${q} días: aún puedes esperar una oferta mejor.`,
          ...(ev && aEv <= q ? [`${ev[1]} cae el ${dm(ev[0])}, antes de que se te acabe.`] : []), ...R, datos]);
      }
      R.push(`Te quedan ${q} días de producto: solo merece la pena adelantarse si es buena oferta.`);
    }
    if (n < 3) {
      R.push(`Solo llevo ${dias(n)} mirando este precio: a partir de 3 te digo si es bueno.`);
      if (ev && aEv <= 21) R.push(`Se acerca ${ev[1]} (${dm(ev[0])}, en ${dias(aEv)}).`);
      return V('RECOPILANDO', 'gray', R);
    }
    R.push(datos);
    if (mx === mn) return V('NORMAL', 'blue', [`El precio no ha cambiado en ${n} días: aún no hay referencias para saber si es bueno.`, ...R]);
    if (mx - mn < mx * 0.02) return V('NORMAL', 'blue', [`El precio apenas se ha movido en ${dias(n)}: esperar o comprar da casi igual.`, ...R]);
    if (ev && aEv > 0 && aEv <= 14 && precio > mn * 1.05)
      return V('ESPERAR', 'amber', [`${ev[1]}: ${dm(ev[0])}, en ${dias(aEv)}. Suele haber bajadas.`, ...R]);
    if (n >= 10 && Math.abs(precio - mediana(precios.slice(-60))) <= precio * 0.02) {
      let texto = 'Es su precio habitual';
      if (mn < precio * 0.97) {
        const visto = h.findLast(x => x.price === mn && hayStock(x)).ts;
        texto += `. Lo más barato que lo he visto: ${eur(mn)}, el ${dmy(dia(visto))}.`;
      } else texto += ' y apenas ha estado más barato: si lo necesitas, cómpralo; si no, espera una oferta.';
      return V('NORMAL', 'blue', [texto, ...R]);
    }
    if (objetivo && precio > objetivo && (precio <= mn * 1.02 || pos <= 0.25)) // manda el objetivo que puso la persona
      return V('NORMAL', 'blue', [`Es de lo más barato que lo he visto, pero aún está ${eur(precio - objetivo)} por encima de tu objetivo de ${eur(objetivo)}.`, ...R]);
    if (precio <= mn) return V('COMPRAR YA', 'green', [`Es el precio más bajo en los ${dias(n)} que llevo mirando.`, ...R]);
    if (precio <= mn * 1.02) return V('BUEN PRECIO', 'green', [`Está a solo ${eur(precio - mn)} de su precio más bajo (${eur(mn)}).`, ...R]);
    if (pos <= 0.25) return V('BUEN PRECIO', 'green', ['Está cerca de lo más barato que ha estado.', ...R]);
    if (pos >= 0.6 && mn === 0) return V('ESPERAR', 'amber', ['El precio supera su mínimo de 0 €.', ...R]);
    if (pos >= 0.6) return V('ESPERAR', 'amber', [(precio >= mx ? 'Está en su precio más alto, un ' : 'Está un ')
      + `${redondeo((precio / mn - 1) * 100)} % por encima de su precio más bajo (${eur(mn)}).`, ...R]);
    return V('NORMAL', 'blue', ['Precio en la zona media. Si no tienes prisa, espera una oferta.', ...R]);
  }

  function veredicto(it, h, hoy) {
    const r = veredictoBase(it, h, hoy), lim = tope(it, hoy), t = dia(hoy);
    const visto = h.length ? dia(h.at(-1).ts) : null;
    if (visto !== null && t - visto > 14 && r.label !== 'COMPRADO') { // con un precio viejo no se aconseja comprar ni esperar
      const q = it.kind === 'recurring' ? diasQuedan(it, hoy) : null;
      const prisa = q !== null && q <= 14 ? [queda(q)] : r.reasons.slice(0, 1).filter(x => x.startsWith('Lo necesitas antes')).map(x => x.split(')')[0] + ').');
      return { label: 'SIN VERIFICAR', tone: 'gray', reasons: [`El último precio que tengo es del ${dmy(visto)}: actualiza antes de decidir.`, ...prisa, ...r.reasons.slice(1)] };
    }
    if (r.label === 'ESPERAR' && lim !== null && lim - t <= 30) {
      const d = Math.max(t, lim - 3);
      r.reasons[0] += ` Cómpralo como tarde ${d === t ? 'hoy' : 'el ' + dm(d)} para que llegue a tiempo.`;
    }
    if ([...COMPRAR, 'NORMAL'].includes(r.label) && h.length && !hayStock(h.at(-1))) {
      const R = r.reasons.filter(x => !x.startsWith('Ahora mismo no hay stock')).map(x => x.replace(' y el precio es bueno: cómpralo ya.', '.'));
      const q = it.kind === 'recurring' ? diasQuedan(it, hoy) : null;
      if (q !== null && q <= 14) return { label: 'SIN STOCK', tone: 'gray', reasons: [queda(q) + ' Aquí no hay stock: busca otra tienda.', ...R.slice(1)] };
      return { label: 'SIN STOCK', tone: 'gray', reasons: ['Ahora mismo no hay stock.', ...R] };
    }
    return r;
  }

  // ---- gráfica
  function serieDiaria(lecturas, fuentes, objetivo, actual) {
    const tiendas = new Map(fuentes.map(s => [s.id, s])), por = new Map(fuentes.map(s => [s.id, new Map()]));
    const fin = lecturas.length ? dia(lecturas.at(-1).ts) : null;
    let fiables = 0, omitidas = 0;
    for (const r of lecturas) {
      const d = dia(r.ts);
      if (d < fin - 89 || !tiendas.has(r.source_id)) continue;
      if (r.sospechoso) { omitidas++; continue; }
      const c = calcular(r.price, tiendas.get(r.source_id));
      if (c.final_price === null) continue;
      fiables++;
      const m = por.get(r.source_id), previo = m.get(d);
      if (!previo || c.final_price < previo.price) m.set(d, { day: iso(d), price: c.final_price, shipping_known: c.shipping_known });
    }
    const series = [], precios = [], fechas = new Set();
    for (const [sid, puntos] of por) {
      const segments = []; let ant = null;
      for (const d of [...puntos.keys()].sort((a, b) => a - b)) {
        if (ant === null || d - ant > 1) segments.push([]);
        segments.at(-1).push(puntos.get(d)); ant = d; precios.push(puntos.get(d).price); fechas.add(d);
      }
      const s = tiendas.get(sid);
      if (segments.length) series.push({ id: sid, name: s.label || s.store || 'Tienda', segments });
    }
    const target = typeof objetivo === 'number' && Number.isFinite(objetivo) && objetivo >= 0 ? objetivo : null;
    let ticks = [];
    if (precios.length) {
      const v = target === null ? precios : [...precios, target];
      let a = Math.min(...v), b = Math.max(...v);
      if (a === b) { const m = Math.max(0.01, b * 0.05); a = Math.max(0, a - m); b += m; }
      ticks = [a, a + (b - a) / 2, b];
    }
    return { series, dates: [...fechas].sort((a, b) => a - b).map(iso), count: fiables, omitted: omitidas, target, current: actual,
      min: precios.length ? Math.min(...precios) : null, max: precios.length ? Math.max(...precios) : null, ticks };
  }

  // ---- ficha de un producto
  const positivo = p => p != null && Number.isFinite(p) && p > 0;
  function salto(precio, ant) {
    if (!positivo(precio)) return true;
    if (!ant || !positivo(ant.price)) return false;
    const p = exacto(ant.price), d = exacto(precio) - p;
    return (d < 0n ? -d : d) * 10n > p * 4n;
  }
  function codigoValido(v) {
    const c = String(v ?? '').trim();
    if (![8, 12, 13, 14].includes(c.length) || !/^[0-9]+$/.test(c) || !Number(c)) return null;
    const s = [...c.slice(0, -1)].reverse().reduce((t, n, i) => t + n * (i % 2 ? 1 : 3), 0);
    return (10 - s % 10) % 10 === Number(c.at(-1)) ? c : null;
  }
  function codigoProducto(fuentes, principal) {
    const cs = new Map();
    for (const s of fuentes) { const c = codigoValido(s.gtin); if (c) cs.set(c.padStart(14, '0'), c); }
    const p = fuentes.find(s => s.url === principal && codigoValido(s.gtin));
    return p ? p.gtin : cs.size === 1 ? [...cs.values()][0] : null;
  }
  const BUSCADORES = [['Google Shopping', 'https://www.google.com/search?tbm=shop&hl=es&q='], ['Idealo', 'https://www.idealo.es/resultados.html?q='],
    ['Amazon ES', 'https://www.amazon.es/s?k='], ['PcComponentes', 'https://www.pccomponentes.com/buscar/?query='],
    ['MediaMarkt', 'https://www.mediamarkt.es/es/search.html?query='], ['HSN', 'https://www.hsnstore.com/catalogsearch/result/?q='],
    ['MyProtein', 'https://www.myprotein.es/search/?text='], ['Amazon DE', 'https://www.amazon.de/s?k=']];
  const buscadores = q => BUSCADORES.map(([site, u]) => ({ site, url: u + encodeURIComponent(q).replace(/%20/g, '+') }));

  function historialDiario(filas, best, tarifas) {
    const D = new Map();
    for (let r of filas) {
      if (r.sospechoso || (best && r.ts > best.ts)) continue;
      if (tarifas) r = { ...r, price: calcular(r.price, tarifas.get(r.source_id) || {}).final_price, list_price: null };
      const k = r.ts.slice(0, 10), c = D.get(k), s = r.in_stock ? 1 : 0, cs = c?.in_stock ? 1 : 0;
      if (!c || s > cs || (s === cs && r.price < c.price)) D.set(k, r);
    }
    const h = [...D].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([ts, v]) => ({ ts, price: v.price, list_price: v.list_price, in_stock: !!v.in_stock }));
    if (best) {
      const c = { ts: best.ts.slice(0, 10), price: tarifas ? best.final_price : best.price, list_price: tarifas ? null : best.list_price, in_stock: !!best.in_stock };
      if (h.length && h.at(-1).ts === c.ts) h[h.length - 1] = c; else h.push(c);
    }
    return h;
  }
  const mejor = (l, campo) => { const s = l.filter(x => x.in_stock), p = s.length ? s : l; return p.length ? minimo(p, x => x[campo]) : null; };

  // fuentes ordenadas por id; precios del producto ordenados por ts e id, con ts en hora local sin zona
  function producto(fila, fuentes, precios, ahora, soloGrafica) {
    const hoy = ahora.slice(0, 10), { prior_date, prior_price, prior_status, ...d } = fila;
    const srcs = fuentes.map(s => ({ ...s })), filas = precios.filter(p => !(p.extra || '').startsWith('DESCARTADA')).map(p => ({ ...p }));
    const ult = new Map(), acep = new Map();
    for (const l of filas) {
      const sid = l.source_id, ant = ult.get(sid);
      let raro = salto(l.price, acep.get(sid));
      if (raro && ant && !salto(l.price, ant)) raro = false;
      l.sospechoso = raro;
      if (!raro) acep.set(sid, l);
      ult.set(sid, l);
    }
    for (const s of srcs) {
      const l = ult.get(s.id);
      const viejo = s.first_error_at && Date.parse(ahora + 'Z') - Date.parse(s.first_error_at.slice(0, 19) + 'Z') >= 3 * 864e5;
      s.health = l?.sospechoso ? 'precio sospechoso' : (s.error_count || 0) >= 3 || viejo ? 'fallando' : 'ok';
      for (const k of ['price', 'list_price', 'kg', 'ts']) s[k] = l ? l[k] : null;
      s.in_stock = l ? !!l.in_stock : null;
      const c = calcular(s.price, s);
      Object.assign(s, c); if (l) Object.assign(l, c);
    }
    const ok = new Set(srcs.filter(s => s.health === 'ok').map(s => s.id));
    const latest = [...ult.values()], cand = latest.filter(r => ok.has(r.source_id)), best = mejor(cand, 'final_price');
    for (const s of srcs) s.best = !!best && s.id === best.source_id;
    if (soloGrafica) return serieDiaria(filas, srcs, d.target_price, best ? best.final_price : null);

    const hist = historialDiario(filas, mejor(cand, 'price')), tarifas = new Map(srcs.map(s => [s.id, s]));
    const ajustar = srcs.some(s => s.shipping_cost || s.coupon_percent || s.coupon_fixed);
    const comparado = best && ajustar ? historialDiario(filas, best, tarifas) : hist;
    d.gtin = codigoProducto(srcs, d.url);
    d.match_links = d.gtin ? buscadores(d.gtin).filter(b => !['Google Shopping', 'Idealo'].includes(b.site)) : [];
    d.sources = srcs; d.history = comparado.slice(-90);
    d.current = best ? { price: best.price, list_price: best.list_price, in_stock: !!best.in_stock, ts: best.ts, kg: best.kg,
      store: srcs.find(s => s.id === best.source_id)?.store ?? '', final_price: best.final_price, shipping_known: best.shipping_known,
      shipping_applied: best.shipping_applied, coupon_applied: best.coupon_applied } : null;
    d.verdict = veredicto(d, best ? comparado : [], hoy);
    if (best && best.final_price === 0) d.verdict = { label: 'SIN VERIFICAR', tone: 'gray', reasons: ['El cupón deja el precio en 0 €: revisa el descuento en Detalle → Editar tienda.'] };
    const agotadas = srcs.filter(s => best && best.in_stock && s.health === 'ok' && s.in_stock === false && s.final_price && s.final_price < best.final_price);
    if (agotadas.length && d.verdict.label !== 'COMPRADO') {
      const s = minimo(agotadas, x => x.final_price);
      d.verdict.reasons[0] += ` En ${s.store} costaba ${eur(s.final_price)}, pero está agotado.`;
    }
    if (best && ajustar) d.verdict.reasons.push('Comparación con las condiciones de envío y cupón actuales.');
    if (best && !best.shipping_known && srcs.some(s => s.shipping_known && s.price !== null && s.id !== best.source_id))
      d.verdict.reasons.push('Falta el envío de la tienda elegida: su total puede subir.');
    if (best && best.kg) d.price_per_kg = redondeo(best.final_price / best.kg, 2);
    d.days_left = d.kind === 'recurring' ? diasQuedan(d, hoy) : null;
    d.errors = srcs.map(s => s.last_error).filter(Boolean);
    d.warnings = latest.map(x => x.extra || '').filter(x => x.startsWith('AVISO'));
    if (best && comparado.length >= 2 && comparado.at(-2).price) d.change_pct = redondeo((comparado.at(-1).price / comparado.at(-2).price - 1) * 100, 1);
    return d;
  }

  // ---- compras
  function validarCompra(b, hoy) {
    if (dia(b?.date) === null || b.date.length !== 10 || b.date > hoy) throw Error('Elige una fecha válida de hoy o anterior.');
    const price = aNumero(b.price);
    if (!positivo(price)) throw Error('El precio debe ser un número mayor que cero.');
    return { date: b.date, price, store: (b.store || '').trim(), note: (b.note || '').trim() };
  }
  function referencia(fuentes, precios, fecha) { // media de mínimos diarios con stock, 30 días antes
    const tar = new Map(fuentes.map(s => [s.id, s])), ant = new Map(), D = new Map(), desde = iso(dia(fecha) - 30);
    for (const p of precios) {
      if (p.ts >= fecha || (p.extra || '').startsWith('DESCARTADA')) continue;
      const a = ant.get(p.source_id); ant.set(p.source_id, p);
      if (p.ts < desde || !p.in_stock || salto(p.price, a)) continue;
      const k = p.ts.slice(0, 10), t = calcular(p.price, tar.get(p.source_id) || {}).final_price;
      if (t !== null) D.set(k, Math.min(D.get(k) ?? t, t));
    }
    return D.size >= 3 ? redondeo(suma([...D.values()].map(p => p / D.size)), 2) : null;
  }
  const ahorro = (base, precio) => base == null ? null : redondeo(base - precio, 2);
  function estadoTrasCompras(it, compras) {
    const u = [...compras].sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id)[0];
    if (u && (!it.prior_date || u.date >= it.prior_date))
      return { last_bought: u.date, bought_price: u.price, status: it.kind === 'recurring' ? 'watching' : 'bought' };
    return { last_bought: it.prior_date, bought_price: it.prior_price, status: it.prior_status || 'watching' };
  }
  function csv(items, compras) {
    const celda = v => {
      const t = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : /^\s*[=+\-@]/.test(v) ? "'" + v : String(v);
      return /[;"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    const f = [['Producto', 'Nombre', 'Categoría', 'Fecha de compra', 'Precio pagado (€)', 'Tienda', 'Nota', 'Referencia (€)', 'Ahorro estimado (€)']];
    for (const i of [...items].sort((a, b) => a.id - b.id)) {
      const cs = compras.filter(c => c.item_id === i.id).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id);
      for (const c of cs.length ? cs : [{}])
        f.push([i.id, i.name, i.category, c.date, c.price, c.store, c.note, c.reference_price, c.date ? ahorro(c.reference_price, c.price) ?? 'sin datos' : '']);
    }
    return '\ufeff' + f.map(l => l.map(celda).join(';') + '\r\n').join('');
  }

  // ---- validación de formularios
  const TEXTOS = { name: 300, category: 80, notes: 4000, image: 2000, role: 40 };
  const ENTEROS = { priority: [1, 3], qty: [1, 999], supply_days: [1, 3650], project_id: [1, 1e9] };
  const PIEZAS = ['socket', 'ddr', 'watts', 'gpu_mm', 'case_mm'];
  const NOMBRES = { name: 'Nombre', category: 'Categoría', notes: 'Notas', image: 'Imagen', role: 'Pieza', priority: 'Prioridad', qty: 'Cantidad',
    supply_days: 'Dura (días)', project_id: 'Proyecto', deadline: 'Necesario antes de', last_bought: 'Última compra', release_date: 'Salida prevista' };
  const vacio = v => v == null || (typeof v === 'string' && !v.trim());
  function importe(v, nombre) {
    if (vacio(v)) return null;
    const n = aNumero(typeof v === 'string' ? v.replace(',', '.') : v);
    if (!Number.isFinite(n) || n < 0) throw Error(`${nombre} debe ser un número igual o mayor que cero.`);
    return n;
  }
  function entero(v, nombre, a, b) {
    if (vacio(v)) return null;
    let n = aNumero(typeof v === 'string' ? v.replace(',', '.') : v);
    if (typeof v === 'string') n = Math.trunc(n);
    if (!Number.isInteger(n) || n < a || n > b) throw Error(`${nombre} debe ser un número entero entre ${a} y ${b}.`);
    return n;
  }
  function validarProducto(b) {
    if (!b || typeof b !== 'object') throw Error('Envía los datos del producto.');
    const r = {};
    for (const [k, v] of Object.entries(b)) {
      if (PIEZAS.includes(k)) {
        if (vacio(v)) r[k] = null;
        else if (k === 'socket' || k === 'ddr') {
          const t = String(v).trim().toUpperCase();
          if (k === 'ddr' && !['DDR4', 'DDR5'].includes(t)) throw Error('Elige DDR4 o DDR5.');
          if (k === 'socket' && !/^(?:AM|FM|LGA|TR|STRX|SWRX|STR|SP)[0-9]{1,4}[A-Z]?[+]?$/.test(t)) throw Error('Escribe el socket sin espacios, por ejemplo AM5.');
          r[k] = t;
        } else {
          if (!/^[0-9]+$/.test(String(v).trim())) throw Error('Introduce un número entero positivo.');
          r[k] = entero(v, k, 1, 5000);
        }
      } else if (k in TEXTOS) {
        if (v != null && typeof v !== 'string') throw Error(`El campo «${NOMBRES[k]}» debe ser texto.`);
        const t = (v || '').trim();
        if ([...t].length > TEXTOS[k]) throw Error(`El campo «${NOMBRES[k]}» es demasiado largo.`);
        r[k] = t || null;
      } else if (k in ENTEROS) r[k] = entero(v, `«${NOMBRES[k]}»`, ...ENTEROS[k]);
      else if (k === 'target_price') r[k] = importe(v, 'El precio objetivo');
      else if (['deadline', 'last_bought', 'release_date'].includes(k)) {
        if (vacio(v)) r[k] = null;
        else if (typeof v !== 'string' || v.length !== 10 || dia(v) === null) throw Error(`«${NOMBRES[k]}» debe ser una fecha válida (AAAA-MM-DD).`);
        else r[k] = v;
      } else if ((k === 'kind' || k === 'status') && !vacio(v)) {
        if (!(k === 'kind' ? ['normal', 'recurring', 'launch', 'event'] : ['watching', 'bought']).includes(v))
          throw Error(k === 'kind' ? 'Tipo de producto no válido.' : 'Estado no válido.');
        r[k] = v;
      }
    }
    return r;
  }
  function validarProyecto(b) {
    const r = {};
    if ('name' in b) {
      const n = typeof b.name === 'string' ? b.name.trim() : '';
      if (!n) throw Error('Ponle un nombre.');
      if ([...n].length > 200) throw Error('El nombre es demasiado largo.');
      r.name = n;
    }
    if ('budget' in b) r.budget = importe(b.budget, 'El presupuesto');
    if ('build' in b) {
      if (!['prebuilt', 'parts', null].includes(b.build)) throw Error('Elige premontado o por piezas.');
      r.build = b.build;
    }
    return r;
  }

  // ---- enlaces
  function avisoEnlace(url) {
    let u; try { u = new URL(url); } catch { return 'Pega un enlace público de producto.'; }
    const h = u.hostname.toLowerCase();
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || url.length > 2000 || !h.includes('.') || /^[\d.]+$/.test(h) || h.includes('[')
      || /\.(local|localhost|internal|lan|home|arpa)$/.test(h)) return 'Pega un enlace público de producto.';
    const tr = u.pathname.split('/').filter(Boolean).map(t => t.toLowerCase().replace(/(.)\.[^.]*$/, '$1'));
    if (!tr.length || (tr.length === 1 && tr[0].length === 2 && tr[0] !== 'dp'))
      return u.search.length > 1 ? null : 'Ese enlace es la portada de la tienda. Abre el producto que quieres y copia su enlace.';
    if (tr.some(t => ['search', 'buscar', 'busqueda', 'catalogsearch', 'resultados', 's'].includes(t)))
      return 'Ese enlace es una búsqueda, con muchos productos. Abre el que quieres y copia su enlace.';
    return null;
  }
  const tiendaDe = url => new URL(url).host.toLowerCase().replace('www.', '');
  function nombreDeEnlace(url) {
    const tr = new URL(url).pathname.split('/').map(t => { try { t = decodeURIComponent(t); } catch { /* se deja tal cual */ } return t.replace(/\.html?$/, ''); });
    const g = t => t.split('-').length, m = tr.reduce((a, b) => g(b) > g(a) ? b : a);
    const p = m.split('-').filter(x => x && !/^\d{5,}$/.test(x)), n = p.join(' ').slice(0, 120);
    return p.length >= 3 ? n[0].toUpperCase() + n.slice(1) : null;
  }

  // ---- asistente de proyecto
  const CLASES = { 2: 'RTX 5050 / RX 7600', 3: 'RTX 5060 / RX 9060 XT 8 GB', 4: 'RTX 5060 Ti 16 GB / RX 9060 XT 16 GB', 5: 'RTX 5070 / RX 9070', 6: 'RTX 5070 Ti / RX 9070 XT', 7: 'RTX 5080', 8: 'RTX 5090' };
  const FUENTE = { 2: 550, 3: 600, 4: 650, 5: 750, 6: 850, 7: 850, 8: 1000 }, MINIMA = { '1080p': 3, '1440p': 4, '4k': 6 };
  const TRAMOS = [[650, 2], [900, 3], [1250, 4], [1650, 5], [2100, 6], [2800, 7]], MONITOR = { '1080p': [110, 230], '1440p': [200, 400], '4k': [380, 750] };
  const PARTES = { '1080p': { gpu: .33, cpu: .16, ram: .10, board: .10, ssd: .08, psu: .08, case: .07, cooler: .04 },
    '1440p': { gpu: .38, cpu: .15, ram: .10, board: .09, ssd: .07, psu: .07, case: .06, cooler: .04 },
    '4k': { gpu: .45, cpu: .14, ram: .09, board: .08, ssd: .07, psu: .07, case: .05, cooler: .03 } };
  const ETIQUETAS = { gpu: 'Tarjeta gráfica', cpu: 'Procesador', ram: 'Memoria RAM', board: 'Placa base', ssd: 'SSD', psu: 'Fuente de alimentación', case: 'Caja', cooler: 'Refrigeración CPU' };
  const GRAFICAS = [['rtx 5090', 8], ['rtx 5080', 7], ['rtx 5070 ti', 6], ['rtx 5070', 5], ['rtx 5060 ti', 4], ['rtx 5060', 3], ['rtx 5050', 2], ['rtx 4090', 8],
    ['rtx 4080 super', 7], ['rtx 4080', 7], ['rtx 4070 ti super', 6], ['rtx 4070 ti', 5.5], ['rtx 4070 super', 5], ['rtx 4070', 4.5], ['rtx 4060 ti', 3.5],
    ['rtx 4060', 3], ['rtx 3060', 2.5], ['rx 9070 xt', 6], ['rx 9070', 5], ['rx 9060 xt', 4], ['rx 7900 xtx', 6.5], ['rx 7900 xt', 6], ['rx 7900 gre', 5],
    ['rx 7800 xt', 4.5], ['rx 7700 xt', 4], ['rx 7600', 2.5]].sort((a, b) => b[0].length - a[0].length);
  const describe = t => CLASES[minimo(Object.keys(CLASES), k => Math.abs(k - t))];
  function claseDe(texto) {
    const t = (texto || '').toLowerCase().replace(/(rtx|rx)\s*(\d{4})/g, '$1 $2').replace(/(\d{4})\s*(ti|xtx|xt|super|gre)\b/g, '$1 $2');
    return GRAFICAS.find(([n]) => t.includes(n))?.[1] ?? null;
  }
  function ram(texto) {
    const t = texto || '';
    for (const m of t.matchAll(/(\d{1,3})\s*GB(?!\s*(?:ssd|nvme|hdd))/gi)) {
      const antes = t.slice(Math.max(0, m.index - 6), m.index).toLowerCase(), fin = m.index + m[0].length;
      if (antes.includes('ssd') || antes.includes('vram') || t.slice(fin, fin + 6).toLowerCase().includes('gddr')) continue;
      return Number(m[1]);
    }
    return null;
  }
  function papel(nombre) {
    const n = (nombre || '').toLowerCase();
    if (n.startsWith('torre')) return 'tower';
    if (n.startsWith('monitor')) return 'monitor';
    if (['kit', 'teclado', 'perif', 'ratón', 'raton', 'auricular'].some(x => n.startsWith(x))) return 'peripherals';
    return Object.keys(ETIQUETAS).find(k => n.startsWith(ETIQUETAS[k].toLowerCase().slice(0, 8))) || null;
  }
  const papelDe = i => i.role || papel(i.name);
  function resumen(items, opcion) {
    const torres = new Set(items.filter(i => papelDe(i) === 'tower').map(i => i.id)), piezas = new Set(items.filter(i => papelDe(i) in ETIQUETAS).map(i => i.id));
    if (!['prebuilt', 'parts'].includes(opcion)) opcion = 'prebuilt';
    const sumar = fuera => {
      const G = new Map();
      for (const i of items) if (!fuera.has(i.id)) { const k = torres.has(i.id) ? 'tower' : i.role || i.id; G.set(k, [...(G.get(k) || []), i]); }
      let total = 0, missing = 0; const counted = [];
      for (const g of G.values()) {
        const ps = [];
        for (const i of g) {
          const c = i.current, pago = i.status === 'bought' ? i.bought_price : null;
          if (pago || c) ps.push([pago ? 0 : 1, pago || hayStock(c) ? 0 : 1, (pago || (c.final_price ?? c.price)) * (i.qty || 1), i.id]);
        }
        if (!ps.length) { missing++; continue; }
        ps.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
        total += ps[0][2]; counted.push(ps[0][3]);
      }
      return { total: redondeo(total, 2), missing, counted };
    };
    if (!torres.size || !piezas.size) return { ...sumar(new Set()), build: null, options: null };
    const o = { prebuilt: sumar(piezas), parts: sumar(torres) }, corto = ({ total, missing }) => ({ total, missing });
    return { ...o[opcion], build: opcion, options: { prebuilt: corto(o.prebuilt), parts: corto(o.parts) } };
  }
  function limpiarRespuestas(b) {
    const n = aNumero(b?.budget);
    if (Number.isNaN(n)) throw Error('Pon un presupuesto en euros');
    if (n < 300 || n > 20000) throw Error('El presupuesto debe estar entre 300 y 20.000 €');
    if (!(b.res in MINIMA)) throw Error('Resolución no válida');
    if (!['tower', 'tower_monitor', 'all', 'reuse'].includes(b.scope)) throw Error('Alcance no válido');
    if (!['prebuilt', 'parts', 'both'].includes(b.mode)) throw Error('Modo de compra no válido');
    return { budget: redondeo(n), res: b.res, scope: b.scope, mode: b.mode };
  }
  function reparto(budget, scope, res) {
    const entre = (x, a, b) => Math.max(a, Math.min(b, x));
    let per = scope === 'all' ? entre(budget * 0.06, 70, 250) : 0, mon = ['tower_monitor', 'all'].includes(scope) ? entre(budget * 0.09, ...MONITOR[res]) : 0;
    if (per + mon > budget * 0.45) { const k = budget * 0.45 / (per + mon); per *= k; mon *= k; }
    per = redondeo(per); mon = redondeo(mon);
    return [budget - per - mon, mon, per];
  }
  function claseObjetivo(torre, res) {
    const t = TRAMOS.find(([l]) => torre <= l)?.[1] ?? 8;
    return res === '1080p' ? Math.min(t, 5) : res === '1440p' ? Math.min(t, 6) : t;
  }
  function evaluar(it, torre, res, obj) {
    const c = it.current, notes = [], name = it.name || '', R = res.toUpperCase();
    let fit = 'sin precio', price = null;
    if (c) {
      price = redondeo((c.final_price ?? c.price) * (it.qty || 1), 2);
      if (!hayStock(c)) notes.push('Sin stock en la última lectura: verifícalo en la tienda');
      const r = torre ? price / torre : 9;
      fit = r <= 1 ? 'ok' : r <= 1.1 ? 'justo' : 'caro';
    }
    const g = claseDe(name);
    if (g === null) notes.push('No reconozco su gráfica por el nombre: revisa sus especificaciones');
    else if (g < MINIMA[res]) notes.push(`Su gráfica (${describe(g)}) se queda corta para ${R}`);
    else if (g < obj - 0.5) notes.push(`Su gráfica (${describe(g)}) está por debajo de la clase que da este presupuesto (${describe(obj)}): compara alternativas`);
    else notes.push(`Su gráfica (${describe(g)}) cumple para ${R}`);
    const r = ram(name);
    if (r !== null && r < 16) notes.push('Menos de 16 GB de RAM: poco para jugar hoy');
    else if (r !== null && r < 32) notes.push('16 GB sirven, pero 32 GB es lo cómodo ahora');
    notes.push('Comprueba el tipo de RAM (DDR4/DDR5), si se puede ampliar, la fuente y la garantía');
    return { item_id: it.id, name, price, fit, notes, gpu_tier: g, in_stock: c ? hayStock(c) : null };
  }
  function comprobaciones(items) {
    const G = new Map(), pz = {}, rep = {};
    for (const i of items) G.set(i.role, [...(G.get(i.role) || []), i]);
    for (let [rol, l] of G) {
      if (l.length > 1) { const f = l.filter(i => i.sources?.length || PIEZAS.some(k => i[k] != null)); if (f.length) l = f; }
      pz[rol] = l.length === 1 ? l[0] : null;
      if (l.length > 1) rep[rol] = l.map(i => `«${i.name || 'sin nombre'}»`).join(' y ');
    }
    const comparar = (titulo, campos, regla, detalle) => {
      const v = campos.map(([r, k]) => pz[r]?.[k] ?? null), dob = campos.filter(([r]) => r in rep).map(([r]) => rep[r]);
      if (dob.length) return `${titulo}: Sin verificar. Tienes más de una candidata: ${dob.join('; ')}. Deja solo la que vas a montar.`;
      if (v.includes(null)) return titulo + ': Sin verificar. Faltan datos: ábrelas con Editar → Especificaciones de la pieza.';
      return `${titulo}: ${regla(...v) ? 'Compatible' : 'Incompatible'}. ${detalle(...v)}`;
    };
    return [
      comparar('Socket', [['cpu', 'socket'], ['board', 'socket']], (a, b) => a === b, (a, b) => `CPU ${a} y placa ${b}.`),
      comparar('Memoria', [['ram', 'ddr'], ['board', 'ddr']], (a, b) => a === b, (a, b) => `RAM ${a} y placa ${b}.`),
      comparar('Potencia estimada', [['cpu', 'watts'], ['gpu', 'watts'], ['psu', 'watts']], (a, b, c) => c >= (a + b) * 1.25,
        (a, b, c) => `CPU ${a} W y gráfica ${b} W, con un margen del 25 %. Fuente de ${c} W. Revisa también conectores y demás componentes.`),
      comparar('Espacio', [['gpu', 'gpu_mm'], ['case', 'case_mm']], (a, b) => a <= b, (a, b) => `Gráfica de ${a} mm y espacio disponible de ${b} mm.`)];
  }
  function plan(ans, items, opcion) {
    const { budget, res, scope, mode } = ans, [torre, monitor, per] = reparto(budget, scope, res), tier = claseObjetivo(torre, res), mn = MINIMA[res];
    const porPiezas = mode !== 'prebuilt', montado = mode !== 'parts', gb = FUENTE[tier];
    const extras = [...(monitor ? [{ role: 'monitor', label: 'Monitor', amount: monitor }] : []), ...(per ? [{ role: 'peripherals', label: 'Periféricos', amount: per }] : [])];
    const split = [{ role: 'tower', label: 'Torre', amount: torre }, ...extras].map(s => ({ ...s, pct: redondeo(s.amount / budget * 100) }));
    const sh = { ...PARTES[res] }; sh.ram += 0.05; sh.gpu -= 0.05;
    const hints = { gpu: `Clase ${describe(tier)}`, cpu: 'Gama media-alta actual (Ryzen 5/7 o Core Ultra 5/7)', ram: '32 GB (2×16). Comprueba DDR4 vs DDR5 según plataforma',
      board: 'Compatible con la CPU; elígela después de la CPU', ssd: '1 TB NVMe', psu: `≥ ${gb} W, 80+ Gold`, case: 'Buen flujo de aire y que quepa la gráfica', cooler: 'Disipador de aire de calidad basta en gama media' };
    const parts = Object.entries(sh).map(([role, s]) => ({ role, label: ETIQUETAS[role], amount: redondeo(torre * s), hint: hints[role] }));
    parts.push({ role: 'margin', label: 'Margen / imprevistos', amount: torre - parts.reduce((t, p) => t + p.amount, 0), hint: 'Envío, cables, ofertas que cambian' });
    const targets = [...(montado ? [{ role: 'tower', label: 'Torre premontada', amount: torre }] : []),
      ...(porPiezas ? parts.filter(p => p.role !== 'margin').map(({ role, label, amount }) => ({ role, label, amount })) : []), ...extras.map(x => ({ ...x }))];
    const { total: known, missing } = resumen(items, opcion || mode), warnings = [], checklist = [];
    if (tier < mn) warnings.push(`Con ${torre} € para la torre, ${res.toUpperCase()} queda justo: la clase mínima recomendable (${describe(mn)}) pide más presupuesto o bajar a una resolución menor.`);
    warnings.push('La RAM DDR5 y los SSD están muy caros en 2026 (la prensa habla de subidas de ~450 % en un año y más al alza). Compara premontado contra piezas y vigila el precio antes de comprar.');
    if (known && known > budget) warnings.push(`Con los precios que lee Mi Lista ahora te pasas ${redondeo(known - budget)} € del presupuesto.`);
    if (scope === 'reuse') warnings.push('Si reaprovechas piezas, resta su valor del presupuesto de la torre antes de comprar.');
    if (scope === 'tower' || scope === 'reuse') warnings.push('No incluyes monitor ni periféricos en este presupuesto: cuéntalos aparte.');
    if (porPiezas) checklist.push('El socket de la CPU debe coincidir con el de la placa (AM5 con Ryzen 7000/9000; AM4 con Ryzen 5000).', 'Placa y RAM del mismo tipo: DDR5 con AM5, DDR4 con AM4.',
      `Fuente de calidad de al menos ${gb} W (80+ Gold) para la clase ${describe(tier)}.`, 'La gráfica debe caber en la caja (mira la longitud máxima admitida).',
      'El disipador debe caber en la caja (altura máxima) y ser compatible con el socket.', 'El SSD NVMe necesita una ranura M.2 libre en la placa.');
    if (montado) checklist.push('Premontado: confirma el tipo de RAM, cuántas ranuras quedan libres y si se puede ampliar.', 'Revisa la fuente (potencia y marca), la garantía y si incluye Windows.');
    return { answers: ans, budget, split, gpu: { tier, label: describe(tier), psu: gb, min_tier: mn, min_label: describe(mn) }, parts: porPiezas ? parts : [],
      candidates: montado ? items.filter(i => papelDe(i) === 'tower').map(i => evaluar(i, torre, res, tier)) : [], targets,
      compatibilidad: porPiezas ? comprobaciones(items) : [], warnings, checklist, totals: { known, budget, gap: redondeo(budget - known, 2), missing } };
  }

  return { redondeo, eur, iso, dia, calcular, validarCondiciones, CAMPOS, eventos, veredicto, producto, salto, codigoValido, buscadores,
    validarCompra, referencia, ahorro, estadoTrasCompras, csv, validarProducto, validarProyecto, avisoEnlace, tiendaDe, nombreDeEnlace,
    papel, resumen, limpiarRespuestas, plan };
})();
if (typeof module !== 'undefined') module.exports = Logica;
