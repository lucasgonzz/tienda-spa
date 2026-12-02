<template>
	<div
	v-if="is_cart_view">
		<!-- Línea normal: control + y −. -->
		<cart-amount-stepper
		v-if="estado.mostrar"
		:linea="article"></cart-amount-stepper>
		<!-- Espera stock o precio pausado: queda el texto de siempre. -->
		<p
		v-else
		class="amount">
			Cantidad: {{ article.amount }}
		</p>
	</div>
</template>
<script>
import CartAmountStepper from '@/components/cart/components/CartAmountStepper'
import { tope_de_linea, estado_del_control } from '@/helpers/cantidad_en_carrito'
import { consultas_de_stock_activas } from '@/helpers/consultas_de_stock'
export default {
	components: { CartAmountStepper },
	props: {
		article: Object,
	},
	computed: {
		is_cart_view() {
			return this.$route.name == 'Cart'
		},
		/** ¿Se muestra el control +/− o el texto "Cantidad: N" (renglón esperando stock, precio pausado)? */
		estado() {
			let config = (this.commerce && this.commerce.online_configuration) || {}
			let tope = tope_de_linea(this.article, config, consultas_de_stock_activas(this.commerce))
			return estado_del_control(this.article, tope, this.flag_activo(this.article.precio_pausado))
		},
	}
}
</script>
