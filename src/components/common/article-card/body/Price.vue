<template>
<div>
	<div
	v-if="puede_ver_precios() || is_promocion_vinoteca">
		<p
		v-if="$route.name == 'Cart' || $route.name == 'Orders'"
		class="product-price">
			<!--
				Los badges de los descuentos y recargos del cliente, ARRIBA del precio, igual que
				en la tarjeta del listado. Solo en el CARRITO: ver badges_de_linea.
			-->
			<span
			v-if="badges_de_linea.length"
			class="price__linea-descuento">
				<b-badge
				v-for="badge in badges_de_linea"
				:key="badge.clave"
				:class="clase_de_badge(badge)">
					{{ badge.texto }}
				</b-badge>
			</span>
			{{ precio_de_linea }}
			<!-- En pedidos cerrados se muestra únicamente el importe histórico. -->
			<span
			v-if="precio_original_de_linea"
			:class="badges_de_linea.length ? 'price__lista' : 'price__tachado'">
				<span v-if="badges_de_linea.length">Precio de lista </span>
				{{ precio_original_de_linea }}
			</span>
		</p>
		<div 
		v-else
		translate="no">
			<p
			class="product-price"
			v-if="is_promocion_vinoteca">
				<!-- Los ajustes del cliente tambien van sobre las promos (decision 2 de Lucas). -->
				<span
				v-if="badges_de_promo.length"
				class="price__linea-descuento">
					<b-badge
					v-for="badge in badges_de_promo"
					:key="badge.clave"
					:class="clase_de_badge(badge)">
						{{ badge.texto }}
					</b-badge>
					<span
					v-if="precio_original_de_promo"
					class="price__lista">
						Precio de lista
						{{ precio_original_de_promo }}
					</span>
				</span>
				{{ price(article.final_price) }}
			</p>
			<div
			v-else>
				
				<div
				class="vinoteca"
				v-if="article.presentacion">
					
					<p
					v-if="!flag_activo(article.precio_pausado)"
					class="precio-unitario">
						Precio Unitario: {{ precio_por_unidad(article) }}
					</p>
					<p
					class="precio-por-caja text-danger">
						Precio X Caja: {{ articlePriceEfectivo(article) }}
					</p>
				<span v-if="lista_personalizada" class="price__lista">
					Precio de lista {{ lista_personalizada }}
				</span>

				</div>

				<p
				class="product-price"
				v-else>
					<!--
						El renglon del descuento, ARRIBA del precio: el badge verde primero y a
						su derecha el precio original tachado. Es el orden de la captura de la
						tarjeta de Mercado Libre, y es al reves que en la ficha, donde el badge
						va a la derecha del precio grande.

						Excluyente con el tachado de oferta personalizada de abajo:
						descuentos_visibles() devuelve [] apenas hay una oferta personalizada
						activa, asi que los dos nunca se dibujan juntos.
					-->
					<span
					v-if="precio_original_con_descuentos || badges_de_descuento.length"
					class="price__linea-descuento">
						<!--
						Verde para los descuentos y ámbar para los recargos del cliente.
						-->
						<b-badge
						v-for="badge in badges_de_descuento"
						:key="badge.clave"
						:class="clase_de_badge(badge)">
							{{ badge.texto }}
						</b-badge>
						<span
						v-if="precio_original_con_descuentos && !lista_personalizada"
						class="price__original-arriba">
							{{ precio_original_con_descuentos }}
						</span>
					</span>
					<span v-if="lista_personalizada" class="price__lista">
						Precio de lista {{ lista_personalizada }}
					</span>
					{{ articlePriceEfectivo(article) }}
					<!--
						El precio original, tachado al lado del descontado. Solo aparece cuando la
						oferta personalizada del comprador hizo que la API dejara final_price ya
						descontado; en cualquier otro caso precio_sin_oferta() devuelve null y
						esto no se renderiza.
					-->
					<span
					v-if="!lista_personalizada && precio_sin_oferta(article)"
					class="price__tachado">
						{{ precio_sin_oferta(article) }}
					</span>
				</p>
				<!--
					La oferta por cantidad del articulo, en un renglon corto DEBAJO del precio:
					"A partir de 10 unidades, 15% de descuento".

					🔴 NO es un badge verde, y la decision es a proposito. El #00A650 es el unico
					color que Lucas pidio copiar literal de Mercado Libre y en esta tarjeta
					significa una cosa precisa: "el precio que estas viendo YA tiene este
					descuento". La oferta por cantidad es al reves — es CONDICIONAL, no esta
					aplicada al numero de al lado y solo aparece si el comprador lleva 10. Con el
					verde de los descuentos reales, la tarjeta diria que el articulo esta 15% off
					cuando no lo esta, y encima competiria con el badge del descuento de verdad
					cuando los dos conviven.

					Va entonces con la misma voz que la ficha del producto (`.price-tramo`): gris,
					chica, a media voz. Es informacion, no un cartel.
				-->
				<p
				v-if="texto_de_la_oferta"
				class="price__oferta-por-cantidad">
					{{ texto_de_la_oferta }}
				</p>

				<!-- Leyenda del mayor descuento por medio de pago (si el comercio la prendió). -->
				<leyenda-descuento variante="tarjeta"></leyenda-descuento>

			</div>
		</div>
	</div>
	<p
	class="info-para-ver-precios"
	v-else>
		<a @click.stop="toLogin">Inicie sesion</a> o 
		<a 
		target="_blank"
		:href="'https://api.whatsapp.com/send?phone='+commerce.phone">Solicite alta de cliente</a> para ver precios
	</p>
</div> 
</template>
<script>
import LeyendaDescuento from '@/components/common/LeyendaDescuento'

export default {
	components: { LeyendaDescuento },
	props: {
		article: Object,
	},
	computed: {
		is_promocion_vinoteca() {
			return typeof this.article.bar_code == 'undefined'
		},
		/** Precio de lista para las tarjetas personalizadas de este catálogo. */
		lista_personalizada() {
			return this.precio_de_lista_personalizado(this.article)
		},
		/** En el carrito personalizado, el renglón usa la misma escala que el subtotal web. */
		precio_de_linea() {
			const recargo = this.$route.name === 'Cart' ? this.recargo_web_del_carrito_ajustado() : 0
			const base = this.article.pivot.price
			return this.price(recargo ? this.precio_web_unitario_ajustado(base, recargo) : base)
		},
		/**
		 * El precio de lista de la línea, en la misma escala que el importe del carrito.
		 *
		 * 🔴 Solo en el CARRITO, y la exclusion de 'Orders' es deliberada: en un pedido ya
		 * cerrado el precio del pivot es HISTORICO — es lo que se cobro el dia que se
		 * confirmo—, y tacharle al lado la base de hoy seria anunciar un ahorro que nadie sabe
		 * si existio. Si el precio de lista bajo desde entonces, incluso seria al reves.
		 *
		 * La base sale de precio_base_de_linea() y no de precio_sin_oferta(): en esta vista
		 * el precio que se muestra es `article.pivot.price`, resuelto por el servidor y SIN el
		 * online_price_surchage que el SPA le suma a final_price. La comparacion tiene que ir
		 * contra el pivot y en su misma escala, o los dos numeros de al lado serian de escalas
		 * distintas.
		 *
		 * @returns {string|null}
		 */
		precio_original_de_linea() {
			if (this.$route.name != 'Cart') {
				return null
			}
			/* Conserva la base de la oferta cuando corresponde al precio de la línea. */
			const recargo = this.recargo_web_del_carrito_ajustado()
			const base_de_oferta = this.precio_base_de_linea(this.article)
			if (base_de_oferta) {
				return recargo
					? this.price(this.precio_web_unitario_ajustado(this.article.precio_sin_oferta, recargo))
					: base_de_oferta
			}
			return this.precio_sin_ajustes_de_cliente(this.article, this.article.pivot.price, recargo)
		},
		/**
		 * Los badges de los ajustes del cliente en la linea del CARRITO. En pedidos ya
		 * cerrados no van: el precio del pivot es historico y los ajustes de hoy pueden no ser
		 * los de ese dia.
		 *
		 * @returns {Array}
		 */
		badges_de_linea() {
			if (this.$route.name != 'Cart') {
				return []
			}
			return this.badges_de_ajustes(this.article)
		},
		/**
		 * Los badges de la promo de vinoteca: solo los ajustes del cliente.
		 *
		 * @returns {Array}
		 */
		badges_de_promo() {
			return this.badges_de_ajustes(this.article)
		},
		/**
		 * El precio de la promo antes de los ajustes del cliente, para tacharlo.
		 *
		 * @returns {string|null}
		 */
		precio_original_de_promo() {
			return this.precio_sin_ajustes_de_cliente(this.article, this.article.final_price)
		},
		/**
		 * El precio original a tachar arriba, por los descuentos generales visibles del
		 * articulo. null en cualquier otro caso, incluido el del comprador con oferta
		 * personalizada, donde manda el tachado chico de al lado.
		 *
		 * @returns {string|null}
		 */
		precio_original_con_descuentos() {
			return this.precio_sin_descuentos(this.article)
		},
		/**
		 * Los badges del precio: los descuentos del articulo (atados a su tachado) y los ajustes
		 * del cliente. Ver badges_de_precio() en el mixin.
		 *
		 * @returns {Array}
		 */
		badges_de_descuento() {
			return this.badges_de_precio(this.article)
		},
		/**
		 * "A partir de 10 unidades, 15% de descuento": la oferta por cantidad del articulo
		 * (`article_price_ranges`), si tiene una (mision oferta-por-cantidad-porcentaje,
		 * 24/9/2026).
		 *
		 * La frase la arma el mixin, que es la misma que muestra la ficha del producto: si se
		 * escribiera dos veces, el dia que cambie la redaccion va a cambiar en uno solo.
		 *
		 * 🔴 En el CARRITO y en los PEDIDOS no va. Alla el precio que se muestra es
		 * `article.pivot.price` —el que el servidor ya resolvio para la cantidad que hay en la
		 * linea—, asi que anunciar la oferta seria o repetir algo ya aplicado o prometer sobre un
		 * pedido cerrado. Esta rama del template es la del LISTADO y por eso alcanza con ponerlo
		 * aca: el carrito y los pedidos salen por el `v-if` de mas arriba.
		 *
		 * 🔴 Y gana la oferta personalizada, igual que en la ficha y por el mismo motivo que en
		 * `CartHelper::get_price()`: si al comprador se le cobra su oferta negociada, el tramo del
		 * articulo no se le aplica y anunciarlo seria prometerle un descuento que no va a ver.
		 *
		 * @returns {string|null}
		 */
		texto_de_la_oferta() {
			if (this.texto_del_mejor_tramo(this.article)) {
				return null
			}
			return this.texto_de_la_oferta_por_cantidad(this.article)
		},
	},
	methods: {
		/**
		 * La clase de un badge segun su tipo: el verde de siempre o el ambar del recargo.
		 *
		 * @param {object} badge
		 * @returns {string}
		 */
		clase_de_badge(badge) {
			return badge.tipo == 'recargo' ? 'price__badge-recargo' : 'price__badge-descuento'
		},
		toLogin() {
			this.$router.push({name: 'Login'})
		},
		toWhatsapp() {
			let link = 'https://api.whatsapp.com/send?phone='+this.commerce.phone
		}
	}
}
</script>
 
<style scoped lang="sass">
// El precio original tachado al lado del descontado. Nunca en rojo: es informacion, no una
// alarma. Un escalon mas chico que el precio de la tarjeta y bajado de opacidad.
.price__tachado
	font-size: 12px
	font-weight: 400
	margin-left: .35em
	color: rgba(0, 0, 0, .45)
	text-decoration: line-through
	// El importe no se parte a la mitad; si no entra al lado, cae entero al renglon de abajo.
	white-space: nowrap

// El renglon del descuento: badge verde + precio tachado, ARRIBA del precio grande. Es un
// bloque para que el precio grande caiga al renglon de abajo, y `flex` con `wrap` para que si
// entran dos badges y el tachado no se recorte ninguno.
.price__linea-descuento
	display: flex
	flex-direction: row
	align-items: center
	flex-wrap: wrap
	gap: .35rem
	margin-bottom: .1rem

// La oferta por cantidad, un renglon corto DEBAJO del precio de la tarjeta. Mismo criterio y
// misma voz que `.price-tramo` de la ficha del producto: gris, chica, pegada al precio, a media
// voz. No lleva el verde #00A650 de los descuentos porque no es un descuento aplicado sino una
// condicion — ver el comentario del template.
.price__oferta-por-cantidad
	margin: .1rem 0 0 0
	font-size: .78rem
	font-weight: 400
	line-height: 1.25
	letter-spacing: -0.01em
	color: #6e6e73
	// El renglon no puede empujar la grilla: si no entra en dos lineas, se corta con puntos
	// suspensivos en vez de estirar la tarjeta y desalinear la fila entera.
	display: -webkit-box
	-webkit-line-clamp: 2
	-webkit-box-orient: vertical
	overflow: hidden
	@media screen and (max-width: 576px)
		font-size: .72rem

// El precio ORIGINAL tachado, al lado del badge. Los 12px salen de la captura. Nunca en rojo:
// es informacion, no una alarma.
.price__original-arriba
	font-size: 12px
	font-weight: 400
	line-height: 1.2
	color: rgba(0, 0, 0, .45)
	text-decoration: line-through
	white-space: nowrap

// El badge verde de la captura, a la IZQUIERDA del tachado. El fondo se clava en #00A650 (el
// unico color que Lucas pidio copiar literal de Mercado Libre) y pisa al `variant="success"`
// de BootstrapVue, que compila el verde de Bootstrap.
.price__badge-descuento
	font-size: 12px
	font-weight: 600
	line-height: 1.3
	padding: 2px 5px
	border-radius: 3px
	white-space: nowrap
	background-color: #00A650
	color: #FFF
	// sass/_nav.sass le da `z-index: 100` a todo .badge y este badge es flex item: sin
	// esto se pinta encima del menu lateral del telefono.
	z-index: auto

// El badge de un RECARGO del cliente: el mismo diseño que el de descuento, en ambar (decision 3
// de Lucas). Tono oscuro para que el texto blanco se lea igual que sobre el verde.
.price__badge-recargo
	font-size: 12px
	font-weight: 600
	line-height: 1.3
	padding: 2px 5px
	border-radius: 3px
	white-space: nowrap
	background-color: #C25E00
	color: #FFF
	// sass/_nav.sass le da `z-index: 100` a todo .badge y este badge es flex item: sin
	// esto se pinta encima del menu lateral del telefono.
	z-index: auto
</style>
