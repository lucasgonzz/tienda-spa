/*
 * Carga la lista de «Mis vehículos» en cualquier camino de sesión (misión
 * tienda-mis-vehiculos-y-equivalencias, ronda 2, 10/12/2026).
 *
 * Con la sesión restaurada por `auth/me` (recarga, otra pestaña) nadie pasa por `after_login`, y sin
 * la lista el selector «Mis vehículos» y el alias en «Compatible con tu …» desaparecen. Este mixin la
 * pide cuando el componente se monta o cuando la sesión se vuelve de cuenta, SIN aplicar el
 * predeterminado (eso es sólo de `after_login`, al iniciar sesión).
 *
 * Sólo pide con cuenta + capacidad `autoparts_enabled` y si la lista no está cargada para este
 * comprador ni la API ya respondió `sin_cuenta`. Sin sesión o sin la capacidad: ningún pedido.
 * Lo usan el bloque del vehículo (Inicio y Catálogo) y el bloque de autopartes de la ficha.
 */
export default {
	computed: {
		/**
		 * Si hay que traer los vehículos guardados del comprador ahora.
		 *
		 * @returns {boolean}
		 */
		should_load_buyer_vehicles() {
			const auth = this.$store.state.auth
			const vehicles = this.$store.state.buyer_vehicles
			if (!auth || !vehicles || !auth.authenticated || !auth.user) {
				return false
			}
			if (!this.$store.getters['vehicle_compatibility/autoparts_enabled']) {
				return false
			}
			return vehicles.loaded_for !== auth.user.id && vehicles.no_account_for !== auth.user.id
		},
	},
	watch: {
		/* Al montar (immediate) y cada vez que pasa a hacer falta (la sesión llega después). */
		should_load_buyer_vehicles: {
			immediate: true,
			handler(needed) {
				if (needed) {
					this.$store.dispatch('buyer_vehicles/fetch').catch(() => {})
				}
			},
		},
	},
}
