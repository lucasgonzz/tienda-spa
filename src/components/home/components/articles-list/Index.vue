<template>
<div
id="articles-list">
	<div
	v-if="!loading_articles && !loading_categories">
		<template v-if="!active_vehicle">
			<promociones-vinoteca></promociones-vinoteca>

			<featured></featured>

			<in-offer></in-offer>

			<novedades></novedades>

			<!--
				Las dos secciones nuevas van DEBAJO de Novedades, en este orden y no en otro: es
				donde las pidió Lucas. La sección "Ofertas" (in-offer, el check `in_offer` del
				artículo) queda donde estaba, arriba de Novedades: son mecanismos distintos.
			-->
			<comprando-mas-pagas-menos></comprando-mas-pagas-menos>

			<combos></combos>
		</template>

		<!--
			Con un filtro elegido este titulo es el h1 de la pagina (mision seo-tiendas; en la
			portada el h1 lo pone Home.vue). .seo-titulo le devuelve el line-height que tenia como
			<p>: el resto del estilo cuelga de .title y no cambia.
		-->
		<h1
		v-if="selected_category || selected_sub_category || selected_bodega || selected_cepa || selected_brand"
		class="title seo-titulo">
			<span
			v-if="selected_category">
				{{ selected_category.name }}
			</span>
			<span
			v-else-if="selected_sub_category">
				{{ selected_sub_category.name }}
			</span>
			<span
			v-else-if="selected_bodega">
				{{ selected_bodega.name }}
			</span>
			<span
			v-else-if="selected_cepa">
				{{ selected_cepa.name }}
			</span>
			<span
			v-else-if="selected_brand">
				{{ selected_brand.name }}
			</span>
		</h1>
		<p
		class="title"
		v-else-if="is_from_search || active_vehicle">
			Resultados
		</p>
		<p
		class="title"
		v-else>
			Ultimos ingresos
		</p>
		<div
		class="cont-models"
		:class="{ 'cont-models--foto-completa': mostrar_foto_completa }"
		v-if="articles.length && !listing_error">

			<article-card
			v-for="article in articles"
			:key="article.id"
			:article="article"></article-card>

			<infinite-loading 
			spinner="spiral"
			:identifier="listing_request"
			@infinite="infiniteHandler">
				<div slot="no-more"></div>
				<div slot="no-results"></div>
				<div slot="error" slot-scope="{ trigger }" class="not-results" data-nosnippet>
					<p role="status">No pudimos cargar más productos.</p>
					<button type="button" class="btn btn-outline-secondary" @click="trigger()">
						Reintentar
					</button>
				</div>
			</infinite-loading>

		</div>
		<div
		v-else-if="listing_error"
		class="text-center m-t-100 m-b-100"
		data-nosnippet>
			<p role="status">No pudimos cargar los productos.</p>
			<button type="button" class="btn btn-outline-secondary" @click="retry_listing">
				Reintentar
			</button>
		</div>
		<div
		v-else
		class="text-with-icon m-t-100 m-b-100"
		data-nosnippet>
			<i class="bi bi-search"></i>
			No se encontraron resultados
		</div>
		
	</div>
	<div
	v-else>
		<div
		v-for="j in 6"
		:key="j">
			<!-- Hace de titulo de las subCategorias -->
			<b-skeleton width="50%" type="input" class="m-t-50 m-b-50"></b-skeleton>
			<div class="cont-models m-t-15">
				<article-card-skeleton
				v-for="i in 10"
				:key="i"></article-card-skeleton>
			</div>
		</div>
	</div>
</div>
</template>
<script>
import InfiniteLoading from 'vue-infinite-loading'

import Featured from '@/components/home/components/articles-list/Featured'
import InOffer from '@/components/home/components/articles-list/InOffer'
import Novedades from '@/components/home/components/articles-list/Novedades'

import ArticleCard from '@/components/common/article-card/Index'
import ArticleCardSkeleton from '@/components/common/ArticleCardSkeleton'
import VueHorizontalList from "vue-horizontal-list"
import articles_mixin from "@/mixins/articles"
import VueScreenSize from 'vue-screen-size'
import { env } from '@/runtime_config'
import { with_vehicle_filter } from '@/store/vehicle_compatibility'
export default {
	name: 'ArticleList',
	mixins: [articles_mixin, VueScreenSize.VueScreenSizeMixin],
	components: {
		PromocionesVinoteca: () => import('@/components/home/components/articles-list/PromocionesVinoteca'),
		ComprandoMasPagasMenos: () => import('@/components/home/components/articles-list/ComprandoMasPagasMenos'),
		Combos: () => import('@/components/home/components/articles-list/Combos'),
		InfiniteLoading,
		Featured,
		InOffer,
		Novedades,
		ArticleCard,
		ArticleCardSkeleton,
		VueHorizontalList,
	},
	data() {
		return {
			index: 0,
			auto_scroll_timeout: null,
			auto_scroll_interval: null,
			auto_scroll_pending_pixels: 0,
			// Eventos con los que se detecta que el comprador intervino: rueda, toque,
			// teclado y click. En Chrome/Edge el click incluye usar la barra de scroll (medido);
			// en Firefox y Safari no se probó.
			// NO se escucha 'scroll' a propósito: el evento del propio scrollBy del autoscroll
			// se despacha en el siguiente frame de render, después de cualquier temporizador,
			// así que una bandera de "es programático" bajada con setTimeout o
			// requestAnimationFrame no es confiable y el autoscroll se cortaba solo en el
			// primer paso (caso medido el 12/10/2026 en la tienda 1.1.0 con 80 px/s).
			// Por eso la intervención se detecta por las entradas del comprador, no por el scroll.
			auto_scroll_events: ['wheel', 'touchstart', 'keydown', 'mousedown'],
		}
	},
	computed: {
		loading_articles() {
			return this.$store.state.categories.loading_articles
		},
		loading_categories() {
			return this.$store.state.categories.loading_categories
		},
		/** Devuelve la acción de carga que falló o null si el listado no tiene error. */
		listing_error() {
			return this.$store.state.categories.listing_error
		},
		/* Reinicia el estado de scroll cuando cambia el listado. */
		listing_request() {
			return this.$store.state.categories.pedido_del_listado
		},
		/* Los carruseles no forman parte de los resultados del vehículo. */
		active_vehicle() {
			return this.$store.getters['vehicle_compatibility/active_vehicle']
		},
		/* La API puede usar tamaños distintos de página según la configuración de tienda. */
		vehicle_last_page() {
			return this.$store.state.categories.vehicle_last_page
		},
		page() {
			return this.$store.state.categories.page
		},
		per_page() {
			return this.$store.state.categories.per_page
		},
		// infiniteId() {
		// 	return this.$store.state.articles.infiniteId
		// },
		sub_categories() {
			return this.$store.state.categories.sub_categories_to_show
		},
		featured() {
			return this.$store.state.articles.featured
		},
		articles() {
			return this.$store.state.categories.articles 
		},
		last_uploads() {
			return this.$store.state.articles.last_uploads
		},
		search_query() {
			const catalog = this.$store.state.categories
			return catalog.submitted_search_query || catalog.search_query
		},
		selected_category() {
			return this.$store.state.categories.selected_category
		},
		selected_bodega() {
			return this.$store.state.categories.selected_bodega
		},
		selected_cepa() {
			return this.$store.state.categories.selected_cepa
		},
		selected_brand() {
			return this.$store.state.categories.selected_brand
		},
		is_from_search() {
			return this.$store.state.categories.is_from_search
		},
		categories() {
			return this.$store.state.categories.categories
		},
		order_by() {
			return this.$store.state.categories.order_by
		},
		online_configuration() {
			if (this.commerce && this.commerce.online_configuration) {
				return this.commerce.online_configuration
			}
			return {}
		},
		/**
		 * Indica si la grilla principal debe mostrar la foto completa en cada tarjeta
		 * (mision soporte-t234-m72, ticket #234).
		 * Solo es true cuando el comercio prendio `mostrar_foto_completa_en_tarjetas`
		 * (un valor ausente, null o 0 cuenta como apagado) Y la grilla es un listado de
		 * resultados de busqueda o de Productos (categoria, subcategoria, marca, bodega,
		 * cepa o vehiculo elegido). La portada sin filtro ("Ultimos ingresos") no se marca.
		 * @returns {boolean}
		 */
		mostrar_foto_completa() {
			return this.flag_activo(this.online_configuration.mostrar_foto_completa_en_tarjetas)
				&& !!(this.is_from_search || this.active_vehicle || this.selected_category || this.selected_sub_category
					|| this.selected_brand || this.selected_bodega || this.selected_cepa)
		},
		is_from_categories() {
			return this.selected_category || this.selected_sub_category || this.selected_brand
		},
		auto_scroll_home_speed() {
			const value = Number(this.online_configuration.auto_scroll_home)
			return Number.isFinite(value) && value > 0 ? value : null
		},
		auto_scroll_home_init_seconds() {
			const value = Number(this.online_configuration.auto_scroll_home_init)
			return Number.isFinite(value) && value >= 0 ? value : 10
		},
		auto_scroll_home_interval_ms() {
			const value = Number(this.online_configuration.auto_scroll_home_interval)
			return Number.isFinite(value) && value > 0 ? value : 1000
		},
	},
	watch: {
		auto_scroll_home_speed() {
			this.restartAutoScroll()
		},
		auto_scroll_home_init_seconds() {
			this.restartAutoScroll()
		},
		auto_scroll_home_interval_ms() {
			this.restartAutoScroll()
		},
	},
	mounted() {
		this.setAutoScrollListeners()
		this.restartAutoScroll()
	},
	beforeDestroy() {
		this.clearAutoScrollTimeout()
		this.stopAutoScroll()
		this.removeAutoScrollListeners()
	},
	methods: {
		restartAutoScroll() {
			this.stopAutoScroll()
			this.clearAutoScrollTimeout()
			if (!this.auto_scroll_home_speed) {
				return
			}
			this.auto_scroll_timeout = setTimeout(() => {
				this.startAutoScroll()
			}, this.auto_scroll_home_init_seconds * 1000)
		},
		clearAutoScrollTimeout() {
			if (this.auto_scroll_timeout) {
				clearTimeout(this.auto_scroll_timeout)
				this.auto_scroll_timeout = null
			}
		},
		startAutoScroll() {
			if (!this.auto_scroll_home_speed || this.auto_scroll_interval) {
				return
			}
			this.auto_scroll_interval = setInterval(() => {
				this.auto_scroll_pending_pixels += this.auto_scroll_home_speed * this.auto_scroll_home_interval_ms / 1000

				const pixels_to_scroll = this.auto_scroll_pending_pixels > 0
					? Math.floor(this.auto_scroll_pending_pixels)
					: Math.ceil(this.auto_scroll_pending_pixels)

				if (pixels_to_scroll !== 0) {
					window.scrollBy(0, pixels_to_scroll)
					this.auto_scroll_pending_pixels -= pixels_to_scroll
				}
			}, this.auto_scroll_home_interval_ms)
		},
		stopAutoScroll() {
			if (this.auto_scroll_interval) {
				clearInterval(this.auto_scroll_interval)
				this.auto_scroll_interval = null
			}
			this.auto_scroll_pending_pixels = 0
		},
		onUserActivity() {
			// Si el autoscroll no está corriendo no hay nada que frenar
			if (!this.auto_scroll_interval) {
				return
			}
			// Una vez que el comprador toma el control, el autoscroll NO se reanuda solo por
			// inactividad (no se llama a restartAutoScroll): queda detenido hasta que se vuelva a
			// montar la portada o cambie alguna de las tres opciones de auto scroll de la configuración.
			this.stopAutoScroll()
		},
		setAutoScrollListeners() {
			this.auto_scroll_events.forEach(event_name => {
				window.addEventListener(event_name, this.onUserActivity, { passive: true })
			})
		},
		removeAutoScrollListeners() {
			/* Un componente puede destruirse antes de montarse en un navegador. */
			if (typeof window === 'undefined') {
				return
			}
			this.auto_scroll_events.forEach(event_name => {
				window.removeEventListener(event_name, this.onUserActivity)
			})
		},
		showContactInfo() {
			if (this.index == 5) {
				return true
				this.index = 0
			} else {
				this.index++
				return false
			}
		},
		right() {
			let ul = document.getElementById('cont-featured')
			ul.scroll(ul.getBoundingClientRect().width - 100, 0)
			console.log(ul.getBoundingClientRect().width)
			this.scroll++
		},
		/**
		 * Reintenta la primera página del listado vigente, sin repetir el registro de búsqueda.
		 * @returns {Promise}
		 */
		retry_listing() {
			return this.$store.dispatch('categories/' + this.listing_error, { refresh: true })
		},
		/**
		 * Pide una página del listado actual con el mismo vehículo que la primera.
		 * @param {object} $state Controles del componente de scroll infinito.
		 */
		infiniteHandler($state) {
			const can_paginate = this.active_vehicle && this.vehicle_last_page !== null
				? this.page < this.vehicle_last_page
				: this.flag_activo(this.online_configuration.scroll_infinito_en_home) || (this.page < 3 || this.is_from_search || this.is_from_categories) && this.articles.length >= 12
			if (can_paginate) {
				this.$store.commit('categories/incrementPage')
				let url = 'articles/'
				if (this.is_from_search) {
					url += 'search/' + encodeURIComponent(this.search_query)
				} else if (this.selected_brand) {
					url += 'from-brand/' + this.selected_brand.id + '/' + this.order_by
				} else if (this.selected_category || this.selected_sub_category || this.selected_bodega || this.selected_cepa) {
					/* Conserva todas las selecciones que acompañaron al pedido de la primera página. */
					const category_id = this.selected_category ? this.selected_category.id : 0
					const sub_category_id = this.selected_sub_category ? this.selected_sub_category.id : 0
					const bodega_id = this.selected_bodega ? this.selected_bodega.id : 0
					const cepa_id = this.selected_cepa ? this.selected_cepa.id : 0
					url += 'from-category/' + category_id + '/' + sub_category_id + '/' + bodega_id + '/' + cepa_id + '/' + this.order_by
				} else {
					url += 'featured-last-uploads'
				}
				url += `/${env('VUE_APP_COMMERCE_ID')}?page=${this.page}`
				console.log(url)
				/* El listado al que pertenece esta página (ver `pedido_del_listado` en
				   store/categories.js). Si mientras vuelve sale un listado nuevo —la recarga de
				   después del login, una búsqueda, otra categoría—, esta página es del viejo y no
				   se puede pegar al nuevo: en Fenix serían artículos con el precio en null. */
				let pedido = this.$store.state.categories.pedido_del_listado
				const page = this.page
				const vehicle = this.active_vehicle
				this.$api.get(with_vehicle_filter(url, vehicle))
				.then(res => {
					console.log(res)
					if (pedido !== this.listing_request || vehicle !== this.active_vehicle) {
						return
					}
					/* Laravel informa la última página. Una API anterior puede omitirla. */
					const pagination = res.data.articles
					if (pagination.data.length) {
						this.$store.commit('categories/addArticles', pagination.data)
					}
					if (!pagination.data.length || (Number.isInteger(pagination.last_page) && page >= pagination.last_page)) {
						$state.complete()
					} else {
						$state.loaded()
					}
				})
				.catch(err => {
					console.log(err)
					if (pedido === this.listing_request && vehicle === this.active_vehicle) {
						this.$store.commit('categories/setPage', page - 1)
						$state.error()
					}
				})
			} else {
				$state.complete()
			}
		},
	}
}
</script>
<style lang="sass">
// Espaciado entre secciones de carrusel en home (Promociones, Destacados, Ofertas, Novedades,
// Comprando más pagás menos, Combos)
#articles-list
	.featured-list
		margin-bottom: 12px
		.vhl-item
			margin: 0 0 20px !important
		// Las flechas de vue-horizontal-list traen `margin: -24px` hacia afuera (cuelgan la mitad de
		// sus 48px fuera del carrusel). El colchón lateral de la portada es de 15px (el padding del
		// `b-container fluid` de App.vue), así que desde los 993px —donde la librería las muestra— la
		// derecha terminaba 9px después del borde y le agregaba scroll horizontal a la página, y la
		// izquierda quedaba cortada 9px antes del borde (medido el 15/10/2026 en Masquito y en el slot:
		// x=1289 a 1280px y x=-9). Con 12px siguen sobresaliendo del carrusel y entran en el colchón.
		// Si el colchón baja de 12px, hay que bajar este número.
		.vue-horizontal-list
			.vhl-btn-left
				margin-left: -12px
			.vhl-btn-right
				margin-right: -12px

.paddings
	padding: 0 0 1em
.cont-featured
	position: relative
.btn-right
	position: absolute
	right: 0
	background: #000
	color: #FFF
	z-index: 100
	top: 45%
	cursor: pointer
</style>
