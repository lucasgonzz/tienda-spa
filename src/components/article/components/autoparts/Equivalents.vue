<template>
	<!--
		Los mismos repuestos de otras marcas y precios. Sin equivalentes no se dibuja nada (lo decide
		el orquestador), ni el título. La grilla copia el corte de columnas de los relacionados.
	-->
	<section
	class="autoparts-equivalents"
	aria-labelledby="autoparts-equivalents-title">
		<p
		id="autoparts-equivalents-title"
		class="autoparts-equivalents__title">
			Equivalencias
		</p>
		<p class="autoparts-equivalents__hint">
			Otras marcas del mismo repuesto, con otros precios.
		</p>

		<div class="autoparts-equivalents__grid">
			<div
			v-for="equivalent in equivalents"
			:key="'equivalente-' + equivalent.id"
			class="autoparts-equivalents__item">
				<article-card
				full_width
				:article="equivalent"></article-card>
				<div class="autoparts-equivalents__meta">
					<compatibility-mark
					:match="equivalent.vehicle_match"></compatibility-mark>
					<span
					v-if="stock_text(equivalent)"
					class="autoparts-equivalents__stock">
						{{ stock_text(equivalent) }}
					</span>
				</div>
			</div>
		</div>
	</section>
</template>
<script>
import { equivalent_stock_text } from '@/helpers/buyer_vehicles'

/**
 * «Equivalencias» de la ficha: tarjetas de artículo (las mismas de los relacionados) y, debajo
 * de cada una, la marca de compatibilidad con el vehículo activo.
 */
export default {
	name: 'Equivalents',
	components: {
		ArticleCard: () => import('@/components/common/article-card/Index'),
		CompatibilityMark: () => import('@/components/article/components/autoparts/CompatibilityMark'),
	},
	computed: {
		/* Hasta 24 equivalentes que trae E4 (arreglo plano). */
		equivalents() {
			return this.$store.state.article_autoparts.equivalents
		},
	},
	methods: {
		/**
		 * Stock de un equivalente, respetando `mostrar_stock_disponible` del comercio.
		 * @param {object} equivalent Artículo equivalente.
		 * @returns {string}
		 */
		stock_text(equivalent) {
			return equivalent_stock_text(equivalent, this.commerce)
		},
	},
}
</script>
<style lang="sass">
.autoparts-equivalents
	margin-top: 24px
	padding-top: 20px
	border-top: 1px solid rgba(0, 0, 0, .12)
	text-align: left

	.autoparts-equivalents__title
		margin: 0 0 4px 0
		font-size: 20px
		font-weight: 600
		line-height: 1.3
		color: rgba(0, 0, 0, .9)

	.autoparts-equivalents__hint
		margin: 0 0 16px 0
		font-size: .88rem
		color: rgba(0, 0, 0, .6)

	// Mismo corte que los relacionados: 3 por fila en escritorio, 2 en tablet y teléfono.
	.autoparts-equivalents__grid
		display: grid
		grid-template-columns: repeat(2, minmax(0, 1fr))
		gap: 16px
		@media screen and (min-width: 992px)
			grid-template-columns: repeat(3, minmax(0, 1fr))

	// La tarjeta trae `width: 100%` por `full_width`; el margen de abajo lo pone el `gap`.
	.autoparts-equivalents__item .model
		margin: 0

	.autoparts-equivalents__item
		min-width: 0
		display: flex
		flex-direction: column
		gap: 6px

	// Chip de compatibilidad y stock, uno junto al otro (se parten en renglones en teléfono).
	.autoparts-equivalents__meta
		display: flex
		flex-wrap: wrap
		align-items: center
		gap: 4px 8px

	.autoparts-equivalents__stock
		font-size: .78rem
		color: rgba(0, 0, 0, .65)
</style>
