<template>
	<div
	class="m-t-15"
	v-if="is_cart_view && article.amount > 1">
		<hr
		class="m-t-0">
		<p
		class="text-left m-b-5">
			Las {{ article.amount }} unidades
		</p>
		<p
		class="product-price">
			{{ price(subtotal_de_linea) }}
		</p>
	</div>
</template>
<script>
export default {
	props: {
		article: Object,
	},
	computed: {
		/** Subtotal de la línea con el mismo precio unitario que el carrito cobra. */
		subtotal_de_linea() {
			const recargo = this.recargo_web_del_carrito_ajustado()
			const base = this.article.pivot.price
			const precio = recargo ? this.precio_web_unitario_ajustado(base, recargo) : base
			return precio * this.article.amount
		},
		is_cart_view() {
			return this.$route.name == 'Cart'
		},
	}
}
</script>

