<template>
	<div
	v-if="visible"
	class="autoparts">
		<equivalents v-if="has_equivalents"></equivalents>
		<fits-vehicles v-if="fitments.length"></fits-vehicles>
	</div>
</template>
<script>
import buyer_vehicles_loader from '@/mixins/buyer_vehicles_loader'

/**
 * Bloque de autopartes de la ficha (misión tienda-mis-vehiculos-y-equivalencias, 10/12/2026):
 * «Equivalencias» y «Sirve para». Va dentro de la tarjeta del artículo, antes de los productos
 * relacionados, y sólo en la ficha (no en el modal de agregar al carrito).
 *
 * Es el orquestador: pide los datos y decide qué se ve. Los datos viven en el store
 * `article_autoparts`; `views/Article.vue` los pide al cargar el artículo y acá se vuelven a
 * pedir cuando cambia el vehículo activo (o cuando la capacidad se enciende después).
 */
export default {
	name: 'Autoparts',
	/* La ficha también necesita la lista para el alias del chip «Compatible con tu …». */
	mixins: [buyer_vehicles_loader],
	components: {
		Equivalents: () => import('@/components/article/components/autoparts/Equivalents'),
		FitsVehicles: () => import('@/components/article/components/autoparts/FitsVehicles'),
	},
	computed: {
		/* Capacidad nueva de la tienda. */
		autoparts_enabled() {
			return this.$store.getters['vehicle_compatibility/autoparts_enabled']
		},
		fitments() {
			return this.$store.state.article_autoparts.fitments
		},
		has_equivalents() {
			return this.$store.getters['article_autoparts/has_equivalents']
		},
		/* Sin la capacidad o sin nada que mostrar no se dibuja nada, ni los títulos. */
		visible() {
			return this.autoparts_enabled && (this.has_equivalents || this.fitments.length > 0)
		},
		/* Clave del vehículo activo: cambia sólo si cambia modelo, año o versión. */
		vehicle_key() {
			const vehicle = this.$store.getters['vehicle_compatibility/active_vehicle']
			return vehicle ? vehicle.model_id + '-' + vehicle.year + '-' + (vehicle.version_id || '') : ''
		},
	},
	watch: {
		/* Con otro vehículo cambia la marca de compatibilidad y el orden de las equivalencias. */
		vehicle_key() {
			this.$store.dispatch('article_autoparts/fetch')
		},
		/* La capacidad llegó después de abrir la ficha (el comercio se carga en paralelo). */
		autoparts_enabled(enabled) {
			if (enabled) {
				this.$store.dispatch('article_autoparts/fetch')
			}
		},
	},
}
</script>
