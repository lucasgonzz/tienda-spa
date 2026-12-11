<template>
	<div
	v-if="article.ranges">
		<div
		v-for="range in article.ranges"
		v-if="mostrar_precio(range)"
		:key="range.min">
			<span v-if="range.precio_sin_ajustes_de_cliente != null" class="price__lista">
				Precio de lista {{ price(range.precio_sin_ajustes_de_cliente) }}
			</span>
			<div class="price-range">
				<span class="price">{{ price(range.price) }}</span>
				<span v-if="range.min > 1" class="p-l-10">desde {{ range.min }} unid.</span>
			</div>
		</div>
	</div>
</template>
<script>
export default {
	props: {
		article: Object,
		is_from_article_page: {
			type: Boolean, 
			default: false
		}
	},
	methods: {
		mostrar_precio(range) {
			return range.min
		}
	}
}
</script>
<style lang="sass">

.price-range
	display: flex  
	flex-direction: row  
	align-items: center
	justify-content: flex-start
	.price
		font-size: 1.5em
		font-weight: bold

.article-card-add-to-cart
	
	.price
		font-size: 1em
</style>
