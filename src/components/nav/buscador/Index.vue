<template>
	<div class="cont-search-input-btn">
		<div class="cont-search">
			<div 
			class="icon">
				<i class="bi bi-search"></i>
			</div>
			<b-form-input
			v-model="query"
			@keyup="callSearch"
			@keydown.down.prevent="mover(1)"
			@keydown.up.prevent="mover(-1)"
			@keydown.enter="onEnter"
			@keydown.esc="cancelar"
			placeholder="¿Que estas buscando?"
			class="input-search"></b-form-input>
			<div 
			v-if="results.length"
			@click="cancelar"
			class="icon icon-right">
				Cancelar
				<!-- <i class="bi bi-x-lg"></i> -->
			</div>
		</div>
		<!-- Caja de resultados: se renderiza solo si hay loading o resultados -->
		<div
		v-if="loading || results.length"
		class="nav-search-results">
			<!-- Contenedor scrolleable que incluye spinner y resultados -->
			<div class="nav-search-results__scroll" ref="caja_resultados">
				<div
				v-if="loading"
				class="cont-center-sm">
				    <b-spinner></b-spinner>
				</div>
				<result
				@clearResults="clearResults"
				@hover="indice_activo = index"
				ref="items"
				v-for="(result, index) in results"
				:key="result.id"
				:activo="index == indice_activo"
				:model="result"></result>
			</div>
			<!-- Pie fijo: botón "Ver todos los resultados" fuera del scroll -->
			<more-results-btn
			@clearResults="clearResults"
			:results="results"></more-results-btn>
		</div>
	</div>				
</template>
<script>
import search from '@/mixins/search'
import articles from '@/mixins/articles'
import { env } from '@/runtime_config'
import { with_vehicle_filter } from '@/store/vehicle_compatibility'
export default {
	// Se suma el mixin "articles" para poder llamar toArticle() desde el teclado (Enter),
	// exactamente el mismo camino que usa el click en Result.vue.
	mixins: [search, articles],
	components: {
		Result: () => import('@/components/nav/buscador/Result'),
		MoreResultsBtn: () => import('@/components/nav/buscador/MoreResultsBtn'),
	},
	data() {
		return {
			loading: false,
			/* Invalida sugerencias cuando cambia el texto, el vehículo o se cierra la caja. */
			request: 0,
			interval: null,
			// Contador del debounce de la busqueda: se declara en data() para que sea reactivo
			// (antes se creaba "al vuelo" dentro de callSearch, sin declarar).
			waiting_time: 0,
			results: [],
			se_busco_con_enter: false,
			// Indice del resultado resaltado por teclado/mouse. -1 = ninguno resaltado.
			indice_activo: -1,
		}
	},
	computed: {
		/* La búsqueda inmediata usa la misma selección que el listado completo. */
		active_vehicle() {
			return this.$store.getters['vehicle_compatibility/active_vehicle']
		},
		query: {
			get() {
				return this.$store.state.categories.search_query
			},
			set(value) {
				this.$store.commit('categories/setSearchQuery', value)
			},
		},
	},
	watch: {
		/* Si ya se buscaba al cambiar el filtro, renueva las sugerencias visibles. */
		active_vehicle() {
			const was_open = this.loading || this.results.length > 0
			this.clearResults()
			if (was_open && this.query.length >= 2 && !this.se_busco_con_enter) {
				this.search()
			}
		},
	},
	/* Invalida el último pedido cuando se desmonta la navegación. */
	beforeDestroy() {
		this.clearResults()
	},
	methods: {
		cancelar() {
			this.clearResults()
			this.query = ''
		},
		/*
			Dispara la busqueda con debounce mientras el usuario escribe.
			Las flechas, Enter, Escape y Tab NO tienen que pasar por aca: se manejan en @keydown
			(mover/onEnter/cancelar) para poder prevenir el comportamiento nativo del input
			(mover el cursor de texto). Antes "this.results = []" se ejecutaba sin condicion,
			lo que vaciaba la lista incluso al apretar una flecha.
		*/
		callSearch(e) {
			// Esc llega como 'Escape' en navegadores modernos y como 'Esc' en algunos viejos.
			if (e.key == 'Enter' || e.key == 'ArrowDown' || e.key == 'ArrowUp' || e.key == 'Escape' || e.key == 'Esc' || e.key == 'Tab') {
				return
			}

			this.clearResults()
			this.se_busco_con_enter = false

			this.loading = true
			if (this.query.length >= 2) {
				this.waiting_time = 1
				this.interval = window.setInterval(() => {
					if (this.waiting_time == 0) {
	                    window.clearInterval(this.interval)
						this.interval = null
						this.search()
					} else {
						this.waiting_time--
					}
				}, 500)
			} else {
				this.loading = false
			}
		},
		/**
		 * Pide sugerencias para el texto y el vehículo vigentes.
		 * @returns {Promise}
		 */
		search() {
			const request = ++this.request
			const query = this.query
			const vehicle = this.active_vehicle
			const url = 'articles/search/' + encodeURIComponent(query) + '/' + env('VUE_APP_COMMERCE_ID')
			this.loading = true
			return this.$api.get(with_vehicle_filter(url, vehicle))
				.then(res => {
					if (request !== this.request || query !== this.query || vehicle !== this.active_vehicle) {
						return
					}
					this.loading = false
					this.results = res.data.articles.data
					this.indice_activo = -1
					this.esconder_resultados()
				})
				.catch(err => {
					if (request !== this.request || query !== this.query || vehicle !== this.active_vehicle) {
						return
					}
					console.log(err)
					this.loading = false
					this.$toast.error('Hubo un error al realizar la búsqueda')
				})
		},
		esconder_resultados() {
			if (this.se_busco_con_enter) {
				this.clearResults()
			}
		},
		/* Cierra la caja y anula el temporizador y las sugerencias en vuelo. */
		clearResults() {
			this.request++
			if (this.interval) {
				window.clearInterval(this.interval)
				this.interval = null
			}
			this.loading = false
			this.results = []
			this.indice_activo = -1
		},
		/*
			Mueve el resaltado dentro de los resultados (flecha abajo/arriba).
			delta = 1 baja, delta = -1 sube. Sin wrap: al pasarse por abajo se queda en el
			ultimo resultado; al subir mas alla del primero se apaga el resaltado (-1) y el
			"foco" logico vuelve a ser el texto escrito.
		*/
		mover(delta) {
			if (!this.results.length) {
				return
			}
			let nuevo = this.indice_activo + delta
			if (nuevo < -1) {
				nuevo = -1
			}
			if (nuevo > this.results.length - 1) {
				nuevo = this.results.length - 1
			}
			this.indice_activo = nuevo
			this.$nextTick(() => {
				this.scrollAlActivo()
			})
		},
		/*
			Enter: si hay un resultado resaltado por teclado/mouse, entra directo a ese
			articulo (mismo camino que el click en Result.vue: toArticle del mixin articles).
			Si no hay ninguno resaltado, mantiene el comportamiento de siempre: busqueda
			completa que navega al Home y scrollea al listado.
		*/
		onEnter(e) {
			if (this.indice_activo >= 0 && this.results[this.indice_activo]) {
				e.preventDefault()
				let articulo = this.results[this.indice_activo]
				this.clearResults()
				this.toArticle(articulo)
				return
			}

			this.se_busco_con_enter = true
			this.clearResults()
			this.searchArticle()
		},
		/*
			Scrollea la caja de resultados lo minimo necesario para que el resaltado quede a
			la vista. Se hace la cuenta a mano con offsetTop/offsetHeight en vez de usar
			scrollIntoView() porque el nav es position: fixed y scrollIntoView tambien
			moveria la ventana/pagina de atras.
		*/
		scrollAlActivo() {
			let contenedor = this.$refs.caja_resultados
			if (!contenedor || this.indice_activo < 0 || !this.$refs.items || !this.$refs.items[this.indice_activo]) {
				return
			}
			let el = this.$refs.items[this.indice_activo].$el
			let margen = 6
			let arriba = el.offsetTop - margen
			let abajo = el.offsetTop + el.offsetHeight + margen
			if (arriba < contenedor.scrollTop) {
				contenedor.scrollTop = arriba
			} else if (abajo > contenedor.scrollTop + contenedor.clientHeight) {
				contenedor.scrollTop = abajo - contenedor.clientHeight
			}
		},
	}
}
</script>
<style lang="sass">
@import '@/sass/_custom'
.cont-search-input-btn
	display: inline-flex	
	position: relative 
	@media screen and (max-width: 992px)
		width: 90%
	@media screen and (min-width: 992px) and (max-width: 1200px)
		width: 400px
	@media screen and (min-width: 1200px) and (max-width: 1400px)
		width: 600px
	@media screen and (min-width: 1400px)
		width: 700px
	.cont-search
		width: 100%
		position: relative
		display: flex
		flex-direction: row
		// box-shadow: 0 2px 4px rgb(0 0 0 / 15%) !important
		// border: 1px solid #ced4da
		// border-radius: 1px 
	.icon 
		background: #FFF
		width: 40px
		display: flex
		flex-direction: row
		align-items: center
		font-size: 1.2em
		justify-content: flex-end
		border-radius: 15px 0 0 15px
		i
			color: rgba(0, 0, 0, .6)

	.icon-right
		border-radius: 0 15px 15px 0
		position: absolute
		height: 100%
		right: 0
		width: 60px
		font-weight: bold
		text-decoration: underline
		cursor: pointer
		justify-content: flex-start
		font-size: 12px
		&:before  
			display: none

	.bg-gray 
		background: #e9ecef !important
	.input-search
		border-radius: 0 15px 15px 0 
		box-shadow: none !important
		border: none !important
		@media screen and (max-width: 992px)
			padding: 18px
		@media screen and (min-width: 992px)
			padding: 22px
	.nav-search-results
		position: absolute
		top: calc(100% + 8px)
		left: 0
		width: 100%
		z-index: 300
		background: #FFF
		border: 1px solid rgba(0, 0, 0, .08)
		border-radius: 14px
		box-shadow: 0 8px 28px rgba(0, 0, 0, .12)
		overflow: hidden
		padding: 6px
		display: flex
		flex-direction: column

		/* Contenedor scrolleable: incluye spinner y resultados */
		.nav-search-results__scroll
			max-height: 60vh
			overflow-y: auto
			/* Necesario para que sea el offsetParent de las filas: si no, offsetTop de
				cada <result> se calcularia relativo a .nav-search-results (que si tiene
				position: absolute), y las cuentas de scrollAlActivo() darian mal. */
			position: relative

			/* Scrollbar neutro: track transparente, thumb gris sutil */
			&::-webkit-scrollbar
				width: 8px
				height: 8px

			&::-webkit-scrollbar-track
				background: transparent

			&::-webkit-scrollbar-thumb
				background-color: rgba(0, 0, 0, .18)
				border-radius: 10px
				border: 2px solid #FFF

			/* Spinner visible con color secundario, espaciado */
			.cont-center-sm
				padding: 24px 0

			.spinner-border
				color: var(--secondary-color)

	/* Estado resaltado para navegación con flechas (Prompt 03) */
	.nav-search-result.is-active
		background: #f5f5f7
</style>