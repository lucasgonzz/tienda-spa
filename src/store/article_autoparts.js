import axios from 'axios'
import { env } from '@/runtime_config'
import { with_vehicle_filter } from '@/store/vehicle_compatibility'
axios.defaults.baseURL = env('VUE_APP_API_URL')
axios.defaults.withCredentials = true

/*
 * Autopartes de la ficha del artículo (misión tienda-mis-vehiculos-y-equivalencias, 10/12/2026):
 * las equivalencias (el mismo repuesto de otras marcas y precios) y «Sirve para» (los vehículos a
 * los que le sirve), con la marca de compatibilidad con el vehículo activo.
 *
 * Endpoint de tienda-api (E4, público, acotado por comercio):
 *   GET /api/articles/autoparts/{article_id}/{commerce_id}?vehicle_model_id&vehicle_year&vehicle_version_id
 *     → {vehicle_match: true|false|null, fitments: [...], equivalents: [...]}
 *
 * 🔴 Un error (artículo de otro comercio, API vieja sin el endpoint) deja el estado vacío y el
 * bloque no se dibuja: la ficha sigue andando. Con la capacidad apagada no se pide nada.
 */

/**
 * Si `article` es un Article de verdad y no una PromocionVinoteca (las promociones no traen
 * `bar_code` y su id choca con el de un artículo cualquiera). Mismo criterio que `articles.js`.
 *
 * @param {object|null} article Artículo de la ficha.
 * @returns {boolean}
 */
function is_real_article(article) {
	return !!article && typeof article.bar_code !== 'undefined'
}

export default {
	namespaced: true,
	state: {
		/* «Sirve para»: vehículos a los que le sirve el artículo. */
		fitments: [],
		/* Artículos equivalentes (misma forma que un ítem de similares, más `vehicle_match`). */
		equivalents: [],
		/* El artículo sirve al vehículo activo: true, false, o null si no hay selección válida. */
		vehicle_match: null,
		/* Artículo al que pertenece lo guardado (para no mostrar lo de otro mientras llega lo nuevo). */
		article_id: null,
		/* Contador de pedidos: descarta la respuesta de un pedido que ya quedó viejo. */
		request: 0,
	},
	getters: {
		/* El bloque «Equivalencias» sólo se dibuja si hay alguna. */
		has_equivalents: state => state.equivalents.length > 0,
	},
	mutations: {
		/* Vuelve todo a vacío. */
		clear(state) {
			state.fitments = []
			state.equivalents = []
			state.vehicle_match = null
			state.article_id = null
		},
		/**
		 * Guarda la respuesta de E4 con los tipos que espera la pantalla.
		 *
		 * @param {object} state Estado del módulo.
		 * @param {object} payload `{article_id, data}`.
		 */
		set_result(state, { article_id, data }) {
			state.article_id = article_id
			state.fitments = Array.isArray(data.fitments) ? data.fitments : []
			state.equivalents = Array.isArray(data.equivalents) ? data.equivalents : []
			state.vehicle_match = typeof data.vehicle_match === 'boolean' ? data.vehicle_match : null
		},
		/* Invalida los pedidos en vuelo y devuelve el número del nuevo. */
		next_request(state) {
			state.request++
		},
	},
	actions: {
		/**
		 * Pide las autopartes del artículo de la ficha (`articles.article_to_show`, igual que
		 * `articles/getSimilars`) con el filtro del vehículo activo. Sin argumentos.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @returns {Promise}
		 */
		fetch({ commit, state, rootState, rootGetters }) {
			commit('next_request')
			const request = state.request
			const article = rootState.articles.article_to_show
			if (!rootGetters['vehicle_compatibility/autoparts_enabled'] || !is_real_article(article)) {
				commit('clear')
				return Promise.resolve()
			}
			/* Cambió de artículo: se suelta lo del anterior mientras llega lo nuevo. */
			if (state.article_id !== article.id) {
				commit('clear')
			}
			const url = with_vehicle_filter(
				'/api/articles/autoparts/' + article.id + '/' + env('VUE_APP_COMMERCE_ID'),
				rootGetters['vehicle_compatibility/active_vehicle']
			)
			return axios.get(url)
			.then(res => {
				if (request !== state.request) return
				commit('set_result', { article_id: article.id, data: res.data || {} })
			})
			.catch(err => {
				if (request !== state.request) return
				console.log(err)
				commit('clear')
			})
		},
	},
}
