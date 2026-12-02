/*
 * Misión tienda-total-inicial-y-margen-tarjeta, borde: el alta genérica (add-to-cart) de una promoción de vinoteca
 * guardaba el pivote local con el recargo web ya sumado, y `total_web` lo volvía a sumar (doble recargo). La promo
 * va con su precio crudo (final_price), igual que un combo; el artículo conserva el recargo en el pivote.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')

const archivo = path.resolve(__dirname, '../src/components/article/components/data/add-to-cart/Index.vue')
const script = compiler.parseComponent(fs.readFileSync(archivo, 'utf8')).script.content
const codigo = babel.transformSync(script, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
const modulo = { exports: {} }
// Los imports del componente no se usan en el método probado: se resuelven con módulos vacíos.
new Function('require', 'module', 'exports', codigo)(() => new Proxy({}, { get: () => () => ({}) }), modulo, modulo.exports)
const metodo = modulo.exports.default.methods.precio_de_pivote_local

const con = article => ({ article, articlePriceEfectivo: () => 105000 })

test('promo vinoteca: el pivote local es el final_price crudo, sin recargo web', () => {
	assert.equal(metodo.call(con({ is_promocion_vinoteca: true, final_price: '100000' }), null), 100000)
})

test('artículo normal: el pivote conserva el precio con recargo (rango o articlePriceEfectivo)', () => {
	assert.equal(metodo.call(con({ id: 1, final_price: '100000' }), null), 105000)
	assert.equal(metodo.call(con({ id: 1, final_price: '100000' }), 99000), 99000)
})
