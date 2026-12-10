<template>
	<section
	class="autoparts-fits"
	aria-labelledby="autoparts-fits-title">
		<p
		id="autoparts-fits-title"
		class="autoparts-fits__title">
			Sirve para
		</p>
		<ul class="autoparts-fits__list">
			<li
			v-for="(line, index) in lines"
			:key="'sirve-' + index">
				{{ line }}
			</li>
		</ul>
	</section>
</template>
<script>
/**
 * Texto del rango de años de un renglón de compatibilidad.
 *
 * @param {number|null} year_from Año desde (puede faltar).
 * @param {number|null} year_to Año hasta (puede faltar).
 * @returns {string} «2008–2012», «2010», «desde 2008», «hasta 2012» o ''.
 */
function year_range(year_from, year_to) {
	if (year_from && year_to) {
		return year_from === year_to ? String(year_from) : year_from + '–' + year_to
	}
	if (year_from) {
		return 'desde ' + year_from
	}
	if (year_to) {
		return 'hasta ' + year_to
	}
	return ''
}

/**
 * «Sirve para» de la ficha: lista de vehículos compatibles, «Marca Modelo [Versión] · años ·
 * observación». Lo heredado de la versión no se distingue para el comprador.
 */
export default {
	name: 'FitsVehicles',
	computed: {
		fitments() {
			return this.$store.state.article_autoparts.fitments
		},
		/* Un renglón de texto por compatibilidad, sin las partes que faltan. */
		lines() {
			const lines = []
			this.fitments.forEach(fitment => {
				lines.push([
					[fitment.brand, fitment.model, fitment.version].filter(Boolean).join(' '),
					year_range(fitment.year_from, fitment.year_to),
					fitment.observation,
				].filter(Boolean).join(' · '))
			})
			return lines
		},
	},
}
</script>
<style lang="sass">
.autoparts-fits
	margin-top: 24px
	padding-top: 20px
	border-top: 1px solid rgba(0, 0, 0, .12)
	text-align: left

	.autoparts-fits__title
		margin: 0 0 12px 0
		font-size: 20px
		font-weight: 600
		line-height: 1.3
		color: rgba(0, 0, 0, .9)

	.autoparts-fits__list
		margin: 0
		padding-left: 1.25rem
		font-size: .92rem
		line-height: 1.5
		color: rgba(0, 0, 0, .8)
		overflow-wrap: anywhere
</style>
