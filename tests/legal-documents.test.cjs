/*
 * Misión tienda-legales-devoluciones — tests de aceptación CA13 a CA18 (tienda-spa).
 *
 * Contrato que fijan estos tests (el detalle está en .mision/TESTS-SPA.md):
 *  - src/helpers/legal_documents.js exporta fetch_legal_documents, normalize_payload,
 *    normalize_document, fallback_document, LEGAL_SLUGS y LEGAL_TITLES.
 *  - src/components/common/LegalDocument.vue (prop `slug`) pide los documentos en `created`
 *    con `axios.get('/api/legal-documents/' + env('VUE_APP_COMMERCE_ID'))`, lee el comercio
 *    de `this.commerce` (mixin global) y usa `this.$store.commit` para el indicador de carga.
 *  - src/components/common/footer/LegalLinks.vue dibuja los cinco links legales del pie.
 *
 * Los tests cargan los .vue con vue-template-compiler y mockean `require`, igual que
 * tests/footer-banner.test.cjs. Cada archivo se carga DENTRO del test que lo usa: si todavía
 * no existe, falla ese test (ENOENT) y no el archivo entero.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')
const VueRouter = require('vue-router')

Vue.config.productionTip = false
// Los componentes de bootstrap-vue y router-link no se registran en el test: se dibujan como etiqueta pelada.
Vue.config.ignoredElements = [/^router-link$/, /^b-/]

const root = path.resolve(__dirname, '..')

// Transporte HTTP falso compartido: cada test reemplaza `get`.
const http_mock = { get() { return Promise.reject(new Error('sin mock')) } }

// Comercio de las pruebas y su identificador (lo devuelve el mock de runtime_config).
const COMMERCE_ID = '16'

/**
 * Carga un .js o .vue del SPA transformando import/export a commonjs y mockeando require.
 * @param {string} file Ruta relativa a la raíz del repo.
 * @returns {*} export default (o module.exports) con template compilado si es .vue.
 */
function load(file) {
 const source = fs.readFileSync(path.join(root, file), 'utf8')
 const sfc = file.endsWith('.vue') ? compiler.parseComponent(source) : null
 const js = babel.transformSync(sfc ? sfc.script.content : source, {
  babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
 }).code
 const module = { exports: {} }
 const stub = { render(h) { return h('div', this.$slots.default) } }
 new Function('require', 'module', 'exports', js)(name => {
  if (name === '@/helpers/legal_documents') return load('src/helpers/legal_documents.js')
  if (name === 'axios') return http_mock
  if (name === '@/runtime_config') return { env: key => (key === 'VUE_APP_COMMERCE_ID' ? COMMERCE_ID : '') }
  return stub
 }, module, module.exports)
 if (sfc) {
  assert.deepEqual(compiler.compile(sfc.template.content).errors, [], file)
  Object.assign(module.exports.default, compiler.compileToFunctions(sfc.template.content))
  module.exports.default.components = Object.fromEntries(Object.keys(module.exports.default.components || {}).map(k => [k, stub]))
 }
 return module.exports.default || module.exports
}

/** Todos los vnodes del árbol (incluye hijos de componentes). */
function nodes(v) {
 return [v, ...(v.componentOptions ? v.componentOptions.children || [] : v.children || []).flatMap(nodes)]
}
/** Texto concatenado del árbol. */
function text(v) { return nodes(v).map(n => n.text || '').join('') }
/** Espera a que se resuelvan las promesas encadenadas (axios falso + then/catch). */
function flush() { return new Promise(resolve => setImmediate(() => setImmediate(resolve))) }

// Router mínimo (modo abstract) para resolver los `to` de router-link a su href real.
const mini_router = new VueRouter({ mode: 'abstract', routes: [
 { path: '/terminos-y-condiciones', name: 'TerminosCondiciones' },
 { path: '/politica-de-privacidad', name: 'PoliticaDePrivacidad' },
 { path: '/politica-de-devoluciones', name: 'PoliticaDeDevoluciones' },
] })
/** href de un vnode: `<a href>` directo o `<router-link :to>` resuelto con el router mínimo. */
function href_of(node) {
 if (node.tag === 'a' && node.data && node.data.attrs && node.data.attrs.href) return node.data.attrs.href
 if (node.tag && /router-link/.test(node.tag)) {
  const to = (node.data && node.data.attrs && node.data.attrs.to) || (node.componentOptions && node.componentOptions.propsData && node.componentOptions.propsData.to)
  if (to) return mini_router.resolve(to).href
 }
 return null
}
/** Links (a o router-link) del árbol con su href y atributos. */
function links(tree) {
 return nodes(tree).filter(n => href_of(n)).map(n => ({ href: href_of(n), text: text(n).trim(), attrs: (n.data && n.data.attrs) || {} }))
}

// ---------- fixtures ----------
const MAIL_VALIDO = 'ventas@mitienda.test'
function commerce_fixture(extra = {}) {
 return { email: MAIL_VALIDO, company_name: 'Vinoteca Test', online_configuration: {}, ...extra }
}
/** Payload válido del contrato §2b con los tres documentos. */
function payload_fixture() {
 const section = (id, title, paragraphs, items) => ({ id, title, paragraphs, items })
 const doc = (slug, title, summary, sections) => ({ slug, title, summary, updated_at: '2026-12-18', updated_label: '18 de diciembre de 2026', sections })
 return {
  version: 1,
  commerce: { display_name: 'Vinoteca Test', legal_name: null, tax_id: null, address: null, email: 'hola@mitienda.test', phone: '+54 9 342 555-1234' },
  documents: {
   'terminos-y-condiciones': doc('terminos-y-condiciones', 'Términos y condiciones', 'Condiciones de compra de Vinoteca Test.', [
    section('quienes-somos', 'Quiénes somos', ['Esta tienda online es de Vinoteca Test.', '<img src=x onerror=alert(1)>'], ['Primer item', 'Segundo item']),
    section('pagos', 'Pagos', ['Los pagos se acreditan al confirmar.'], []),
    section('arrepentimiento', 'Derecho de arrepentimiento', [], ['Diez días corridos.']),
   ]),
   'politica-de-privacidad': doc('politica-de-privacidad', 'Política de privacidad', 'Cómo cuidamos tus datos.', [
    section('responsable', 'Responsable', ['Vinoteca Test.'], []),
   ]),
   'politica-de-devoluciones': doc('politica-de-devoluciones', 'Política de devoluciones y cambios', 'Tenés 10 días corridos para arrepentirte.', [
    section('arrepentimiento', 'Derecho de arrepentimiento (10 días)', ['Podés arrepentirte dentro de los 10 días corridos.'], []),
    section('reintegro', 'Reintegro del dinero', ['Te devolvemos el importe completo.'], ['Por el mismo medio de pago']),
   ]),
  },
 }
}
/** Instancia LegalDocument sin montar (como el footer del test existente), con store y route falsos. */
function legal_document(slug, commerce, commits = []) {
 const Component = load('src/components/common/LegalDocument.vue')
 return new Vue({
  ...Component, mixins: [], propsData: { slug },
  data() { return { commerce: commerce || commerce_fixture(), ...(Component.data ? Component.data.call({}) : {}) } },
  beforeCreate() {
   this.$store = { commit(name, value) { commits.push([name, value]) }, state: {}, getters: {} }
   this.$route = { hash: '', name: 'x', params: {}, query: {} }
  },
 })
}
/** metaInfo del componente (función o literal), evaluado contra la instancia. */
function meta_info(vm) {
 const opt = vm.$options.metaInfo
 return typeof opt === 'function' ? opt.call(vm) : opt
}

// ---------- CA13: router ----------
test('CA13 router: /politica-de-devoluciones resuelve a PoliticaDeDevoluciones, indexable y antes de *', () => {
 const source = fs.readFileSync(path.join(root, 'src/router/index.js'), 'utf8')
 const js = babel.transformSync(source, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
 const module = { exports: {} }
 // Vistas = marcas con su nombre; `vue` sin install real para no tocar el prototipo global.
 new Function('require', 'module', 'exports', js)(name => {
  if (name === 'vue') return { use() {} }
  if (name === 'vue-router') return VueRouter
  if (name === 'vue-router-back-button') return { install() {} }
  const view = name.match(/views\/(.+)\.vue$/)
  return view ? { view_name: view[1] } : {}
 }, module, module.exports)
 const router = module.exports.default
 const resolved = router.resolve('/politica-de-devoluciones').route
 assert.equal(resolved.name, 'PoliticaDeDevoluciones')
 assert.equal(resolved.matched[0].components.default.view_name, 'PoliticaDeDevoluciones')
 assert.ok(!(resolved.meta && resolved.meta.noindex), 'no debe llevar meta.noindex')
 const routes = router.options.routes
 const own = routes.findIndex(r => r.path === '/politica-de-devoluciones')
 const star = routes.findIndex(r => r.path === '*')
 assert.ok(own >= 0 && star >= 0 && own < star, 'declarada antes de *')
 assert.equal(router.resolve('/terminos-y-condiciones').route.name, 'TerminosCondiciones')
 assert.equal(router.resolve('/politica-de-privacidad').route.name, 'PoliticaDePrivacidad')
})

// ---------- CA14: render con payload ----------
test('CA14 render con payload: título, fecha, secciones con id, texto escapado, mailto y links cruzados', async () => {
 http_mock.get = url => { http_mock.last_url = url; return Promise.resolve({ data: payload_fixture() }) }
 const vm = legal_document('terminos-y-condiciones')
 await flush()
 const tree = vm._render()
 const all = nodes(tree)
 assert.equal(http_mock.last_url, '/api/legal-documents/' + COMMERCE_ID)
 const h1 = all.find(n => n.tag === 'h1')
 assert.equal(text(h1).trim(), 'Términos y condiciones')
 assert.match(text(tree), /Última actualización: 18 de diciembre de 2026/)
 const sections = all.filter(n => n.tag === 'section' && n.data && n.data.attrs && n.data.attrs.id)
 assert.deepEqual(sections.map(s => s.data.attrs.id), ['quienes-somos', 'pagos', 'arrepentimiento'])
 const first = sections[0]
 assert.equal(text(nodes(first).find(n => n.tag === 'h2')).trim(), 'Quiénes somos')
 assert.equal(nodes(first).filter(n => n.tag === 'p').length, 2)
 assert.deepEqual(nodes(first).filter(n => n.tag === 'li').map(n => text(n).trim()), ['Primer item', 'Segundo item'])
 // Texto plano: el HTML del párrafo se ve como texto, no crea nodos ni usa innerHTML.
 assert.match(text(first), /<img src=x onerror=alert\(1\)>/)
 assert.equal(all.some(n => n.tag === 'img'), false)
 assert.ok(all.every(n => !(n.data && n.data.domProps && n.data.domProps.innerHTML)))
 // Contacto: mail como mailto y teléfono como texto.
 assert.ok(links(tree).some(l => l.href === 'mailto:hola@mitienda.test'))
 assert.match(text(tree), /\+54 9 342 555-1234/)
 // Links a los otros dos documentos.
 const hrefs = links(tree).map(l => l.href)
 assert.ok(hrefs.includes('/politica-de-privacidad'), hrefs.join())
 assert.ok(hrefs.includes('/politica-de-devoluciones'), hrefs.join())
 vm.$destroy()
})

test('CA14 indicador de carga: prende al pedir y apaga con mensaje vacío al terminar', async () => {
 http_mock.get = () => Promise.resolve({ data: payload_fixture() })
 const commits = []
 const vm = legal_document('politica-de-devoluciones', null, commits)
 await flush()
  assert.ok(commits.some(c => c[0] === 'auth/setLoading' && c[1] === true), 'prende la carga')
 const last_loading = commits.filter(c => c[0] === 'auth/setLoading').pop()
 assert.equal(last_loading[1], false)
 assert.deepEqual(commits.filter(c => c[0] === 'auth/setMessage').pop(), ['auth/setMessage', ''])
 vm.$destroy()
})

test('CA14 helper: normaliza el contrato, descarta secciones inválidas y tolera claves extra y otra versión', () => {
 const helper = load('src/helpers/legal_documents.js')
 assert.equal(helper.normalize_payload(null), null)
 assert.equal(helper.normalize_payload('x'), null)
 assert.equal(helper.normalize_payload({}), null)
 assert.equal(helper.normalize_payload({ documents: 'x' }), null)
 const data = payload_fixture()
 data.version = 2
 data.extra = true
 data.documents['politica-de-privacidad'].sections.push(
  { id: 'sin-titulo', title: '', paragraphs: ['x'], items: [] },
  { id: 'mal-paragraphs', title: 'T', paragraphs: 'no-es-array', items: [] },
  { id: 'mezcla', title: 'Mezcla', paragraphs: ['ok', 5, null], items: ['i', {}] },
 )
 const normalized = helper.normalize_payload(data)
 const sections = normalized.documents['politica-de-privacidad'].sections
 assert.deepEqual(sections.map(s => s.id), ['responsable', 'mezcla'])
 assert.deepEqual(sections[1].paragraphs, ['ok'])
 assert.deepEqual(sections[1].items, ['i'])
 assert.equal(helper.normalize_document({ title: '', sections: [] }), null)
 assert.deepEqual(helper.LEGAL_SLUGS, ['terminos-y-condiciones', 'politica-de-privacidad', 'politica-de-devoluciones'])
 assert.equal(helper.LEGAL_TITLES['politica-de-devoluciones'], 'Política de devoluciones y cambios')
})

test('CA14 helper: fetch_legal_documents pide el endpoint y nunca rechaza', async () => {
 const helper = load('src/helpers/legal_documents.js')
 let asked = null
 const ok = await helper.fetch_legal_documents({ get(url) { asked = url; return Promise.resolve({ data: payload_fixture() }) } }, 16)
 assert.equal(asked, '/api/legal-documents/16')
 assert.ok(ok.documents['politica-de-devoluciones'])
 const failed = await helper.fetch_legal_documents({ get() { return Promise.reject({ response: { status: 429 } }) } }, 16)
 assert.equal(failed, null)
})

// ---------- CA15: fallback ----------
const FALLBACK_CASES = [
 ['API vieja (get rechaza 404)', () => Promise.reject({ response: { status: 404 } })],
 ['payload vacío {}', () => Promise.resolve({ data: {} })],
 ['payload sin el slug pedido', () => {
  const data = payload_fixture()
  delete data.documents['politica-de-devoluciones']
  delete data.documents['terminos-y-condiciones']
  return Promise.resolve({ data })
 }],
]
for (const [label, responder] of FALLBACK_CASES) {
 test('CA15 fallback ' + label + ': título, mail del comercio, 10 días y artículo 34, sin excepción y sin carga colgada', async () => {
  http_mock.get = responder
  for (const [slug, title] of [['terminos-y-condiciones', 'Términos y condiciones'], ['politica-de-privacidad', 'Política de privacidad'], ['politica-de-devoluciones', 'Política de devoluciones y cambios']]) {
   const commits = []
   const vm = legal_document(slug, commerce_fixture({ online_configuration: { footer_contacto_email: 'hola@mitienda.test' } }), commits)
   await flush()
   const tree = vm._render()
   assert.equal(text(nodes(tree).find(n => n.tag === 'h1')).trim(), title, slug)
   assert.match(text(tree), /hola@mitienda\.test/, 'el mail del pie le gana al del comercio: ' + slug)
   assert.doesNotMatch(text(tree), /CUIT|Sucre|Pinocho/i)
   if (slug === 'politica-de-devoluciones') {
    assert.match(text(tree), /10 días corridos/)
    assert.match(text(tree), /artículo 34/)
   }
   assert.equal(commits.filter(c => c[0] === 'auth/setLoading').pop()[1], false, 'apaga la carga: ' + slug)
   vm.$destroy()
  }
 })
}

test('CA15 fallback: mail del comercio si el del pie es inválido; "la sección Contacto" si no hay ninguno', async () => {
 http_mock.get = () => Promise.reject({ response: { status: 404 } })
 let vm = legal_document('politica-de-privacidad', commerce_fixture({ online_configuration: { footer_contacto_email: 'no-es-un-mail' } }))
 await flush()
 assert.match(text(vm._render()), /ventas@mitienda\.test/)
 vm.$destroy()
 vm = legal_document('politica-de-privacidad', commerce_fixture({ email: 'tampoco', online_configuration: { footer_contacto_email: '' } }))
 await flush()
 const body = text(vm._render())
 assert.match(body, /la sección Contacto/)
 assert.doesNotMatch(body, /@|null|undefined/)
 vm.$destroy()
})

test('CA15 helper: fallback_document de devoluciones abre con la sección arrepentimiento', () => {
 const helper = load('src/helpers/legal_documents.js')
 const doc = helper.fallback_document('politica-de-devoluciones', commerce_fixture())
 assert.equal(doc.title, 'Política de devoluciones y cambios')
 assert.equal(doc.sections[0].id, 'arrepentimiento')
 const body = JSON.stringify(doc)
 assert.match(body, /10 días corridos/)
 assert.match(body, /Ley 24\.240/)
 assert.match(body, /ventas@mitienda\.test/)
 const terms = helper.fallback_document('terminos-y-condiciones', { online_configuration: {} })
 assert.equal(terms.title, 'Términos y condiciones')
 assert.match(JSON.stringify(terms), /la sección Contacto/)
})

// ---------- CA16: sin datos de terceros ----------
test('CA16 sin datos de terceros: ni en las 5 piezas ni en ningún archivo de src', () => {
 const files = ['src/views/TerminosCondiciones.vue', 'src/views/PoliticaDePrivacidad.vue', 'src/views/PoliticaDeDevoluciones.vue',
  'src/components/common/LegalDocument.vue', 'src/helpers/legal_documents.js']
 for (const file of files) {
  const content = fs.readFileSync(path.join(root, file), 'utf8')
  for (const forbidden of ['30-71198576', 'Sucre', 'Pinocho', 'Oferente', 'contacto@', 'v-html']) {
   assert.equal(content.toLowerCase().includes(forbidden.toLowerCase()), false, file + ' contiene ' + forbidden)
  }
 }
 // Equivalente a: grep -rn -i "30-71198576\|pinocho\|sucre 1530" src
 const offenders = []
 function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
   const full = path.join(dir, entry.name)
   if (entry.isDirectory()) walk(full)
   else if (/\.(vue|js|scss|sass|css|json|html)$/.test(entry.name) && /30-71198576|pinocho|sucre 1530/i.test(fs.readFileSync(full, 'utf8'))) offenders.push(path.relative(root, full))
  }
 }
 walk(path.join(root, 'src'))
 assert.deepEqual(offenders, [])
})

// ---------- CA17: links legales del pie ----------
test('CA17 LegalLinks: cinco links, el de arrepentimiento con ancla y el externo con noopener', () => {
 const LegalLinks = load('src/components/common/footer/LegalLinks.vue')
 const vm = new Vue({ ...LegalLinks, mixins: [], beforeCreate() { this.$route = { hash: '', name: 'Home', params: {}, query: {} } } })
 const tree = vm._render()
 const found = links(tree)
 const hrefs = found.map(l => l.href)
 for (const expected of ['/terminos-y-condiciones', '/politica-de-privacidad', '/politica-de-devoluciones', '/politica-de-devoluciones#arrepentimiento']) {
  assert.ok(hrefs.includes(expected), 'falta ' + expected + ' en ' + hrefs.join())
 }
 assert.equal(found.length, 5)
 assert.match(found.find(l => l.href === '/politica-de-devoluciones#arrepentimiento').text, /Botón de arrepentimiento/)
 const external = found.find(l => l.href === 'https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario')
 assert.ok(external, 'falta el link de Defensa del Consumidor')
 assert.equal(external.attrs.target, '_blank')
 assert.match(external.attrs.rel, /noopener/)
 assert.match(external.text, /Defensa de las y los consumidores/)
 vm.$destroy()
})

test('CA17 el pie real registra y monta LegalLinks', () => {
 const source = fs.readFileSync(path.join(root, 'src/components/common/footer/Index.vue'), 'utf8')
 const sfc = compiler.parseComponent(source)
 assert.match(sfc.script.content, /LegalLinks\s*:\s*\(\)\s*=>\s*import\(['"]@\/components\/common\/footer\/LegalLinks['"]\)/, 'registrado con import diferido')
 assert.match(sfc.template.content, /<legal-links[\s>/]/, 'montado en el template')
})

// ---------- CA18: metaInfo ----------
test('CA18 metaInfo: título del documento y descripción del summary en vmid description', async () => {
 http_mock.get = () => Promise.resolve({ data: payload_fixture() })
 const vm = legal_document('politica-de-devoluciones')
 await flush()
 const info = meta_info(vm)
 assert.equal(info.title, 'Política de devoluciones y cambios')
 assert.equal('titleTemplate' in info, false, 'no pisa el titleTemplate de App.vue')
 const description = (info.meta || []).find(m => m.vmid === 'description')
 assert.equal(description.content, 'Tenés 10 días corridos para arrepentirte.')
 const og = (info.meta || []).find(m => m.vmid === 'og:description')
 assert.equal(og.content, 'Tenés 10 días corridos para arrepentirte.')
 vm.$destroy()
})

test('CA18 metaInfo: sin payload sólo el título, sin descripción vacía', async () => {
 http_mock.get = () => Promise.reject({ response: { status: 404 } })
 const vm = legal_document('politica-de-privacidad')
 await flush()
 const info = meta_info(vm)
 assert.equal(info.title, 'Política de privacidad')
 for (const m of (info.meta || []).filter(x => x.vmid === 'description' || x.vmid === 'og:description')) {
  assert.ok(typeof m.content === 'string' && m.content.trim() !== '', 'meta sin contenido')
 }
 vm.$destroy()
})
