const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')

const ruta = path.resolve(__dirname, '../src/mixins/generals.js')
const codigo = babel.transformSync(fs.readFileSync(ruta, 'utf8'), {
	babelrc: false,
	configFile: false,
	plugins: ['@babel/plugin-transform-modules-commonjs'],
}).code
const modulo = { exports: {} }
new Function('require', 'module', 'exports', codigo)(() => ({}), modulo, modulo.exports)

const precios = {
	...modulo.exports.default.methods,
	puede_ver_precios: () => true,
	price: value => String(value),
	commerce: { online_configuration: {} },
}

test('en el carrito se muestra la base aunque el recargo supere el precio de lista', () => {
	const articulo = {
		precio_sin_ajustes_de_cliente: 100.25,
		ajustes_de_cliente: [{ tipo: 'recargo', percentage: 5 }],
	}

	assert.equal(precios.precio_sin_ajustes_de_cliente(articulo, 105.26), '100.25')
})

test('la lista conserva centavos ante el redondeo del precio con descuento', () => {
	const articulo = {
		precio_sin_ajustes_de_cliente: 100.05,
		ajustes_de_cliente: [{ tipo: 'descuento', percentage: 90 }],
	}

	assert.equal(precios.precio_sin_ajustes_de_cliente(articulo, 10.01), '100.05')
})

test('el descuento del 100% también permite mostrar la lista', () => {
	const articulo = {
		precio_sin_ajustes_de_cliente: 100.05,
		ajustes_de_cliente: [{ tipo: 'descuento', percentage: 100 }],
	}

	assert.equal(precios.precio_sin_ajustes_de_cliente(articulo, 0), '100.05')
})

test('una cantidad con otro tramo muestra la base del tramo efectivamente cobrado', () => {
	const articulo = {
		precio_sin_ajustes_de_cliente: 100,
		ajustes_de_cliente: [{ tipo: 'descuento', percentage: 10 }],
	}

	assert.equal(precios.precio_sin_ajustes_de_cliente(articulo, 72), '80')
})
