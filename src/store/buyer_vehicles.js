import axios from 'axios'
import { env } from '@/runtime_config'
import { to_filter_vehicle, same_vehicle } from '@/helpers/buyer_vehicles'
axios.defaults.baseURL = env('VUE_APP_API_URL')
axios.defaults.withCredentials = true

/*
 * Vehículos guardados del comprador logueado («Mis vehículos», misión
 * tienda-mis-vehiculos-y-equivalencias, 10/12/2026). Calcado de buyer_addresses.js.
 *
 * Endpoints de tienda-api (auth:buyer, cada comprador ve los suyos):
 *   GET    /api/buyer/vehicles       → {models: [...]} (el predeterminado primero)
 *   POST   /api/buyer/vehicles       → {model} 201 (el primero queda predeterminado)
 *   PUT    /api/buyer/vehicles/{id}  → {model} (`{alias}` y/o `{is_default: true}`)
 *   DELETE /api/buyer/vehicles/{id}  → {models} (si era el predeterminado, el más nuevo pasa a serlo)
 *   POST   /api/vehicle-compatibility/{comercio}/plate con `scope: 'catalog'` → {vehicle} (no guarda nada)
 * Errores: 422 `{codigo: 'sin_cuenta'}` con la ficha de invitado, 422 `{codigo: 'sin_vehiculos'}` si la
 * tienda no los permite, 422 `{codigo: 'vehiculo', message, errors}` por validación o tope, 404 si no es suyo.
 *
 * Las acciones RECHAZAN con el error de axios: quien llama decide qué decirle al comprador
 * (ver `vehicle_error_message`). La carga de estas pantallas usa los indicadores propios de cada
 * componente (como Mis direcciones), no el global de `auth`.
 */

/**
 * El texto para el comprador de un error de estos endpoints. Nunca el detalle técnico.
 *
 * @param {object} error Error de axios.
 * @returns {string}
 */
export function vehicle_error_message(error) {
	const data = error && error.response && error.response.data ? error.response.data : {}
	const status = error && error.response ? error.response.status : null
	if (data.codigo === 'sin_cuenta') {
		return 'Los vehículos se guardan en tu cuenta. Iniciá sesión con tu cuenta para usarlos.'
	}
	if (status === 404 && data.message && String(data.message).indexOf('patente') !== -1) {
		return String(data.message)
	}
	if (status === 404) {
		return 'Ese vehículo ya no está en tu cuenta.'
	}
	if (status === 401 || status === 419) {
		return 'Tu sesión se cerró. Volvé a iniciar sesión para usar tus vehículos.'
	}
	if (status === 429) {
		return 'Hubo muchas consultas de patente. Esperá unos minutos o elegí marca, modelo y año.'
	}
	if (status === 422 && data.errors) {
		/* El primer mensaje de validación es el más útil para el comprador. */
		const first_field = Object.keys(data.errors)[0]
		if (first_field && data.errors[first_field] && data.errors[first_field][0]) {
			return String(data.errors[first_field][0])
		}
	}
	if (status === 422 && data.message) {
		return String(data.message)
	}
	return 'No pudimos guardar el vehículo. Probá de nuevo en un rato.'
}

/**
 * Mismo orden que el servidor: el predeterminado primero, después el más reciente (id desc).
 *
 * @param {Array} list Vehículos.
 * @returns {Array}
 */
function sort_vehicles(list) {
	return list.slice().sort((first, second) => {
		if (!!first.is_default !== !!second.is_default) {
			return first.is_default ? -1 : 1
		}
		return second.id - first.id
	})
}

/**
 * Plugin de Vuex (se registra en store/index.js): cuando cierra sesión o entra otro comprador en la
 * misma pestaña se vacía la lista de vehículos guardados y la oferta pendiente. Mira la mutación
 * `auth/setUser`, por donde pasan todos los caminos de sesión. El filtro del navegador
 * (localStorage) NO se toca: es del navegador, no de la cuenta.
 *
 * @param {object} store Instancia de Vuex.
 */
export function observe_buyer_vehicles(store) {
	/* Comprador de la sesión antes de la mutación. */
	let previous_user_id = store.state.auth && store.state.auth.user ? store.state.auth.user.id : null
	store.subscribe(mutation => {
		if (mutation.type !== 'auth/setUser') {
			return
		}
		const current_user_id = mutation.payload && mutation.payload.id ? mutation.payload.id : null
		if (current_user_id === previous_user_id) {
			return
		}
		/* Pasar de «sin comprador» a uno no tiene nada que soltar. */
		if (previous_user_id !== null || current_user_id === null) {
			store.commit('buyer_vehicles/clear')
		}
		previous_user_id = current_user_id
	})
}

export default {
	namespaced: true,
	state: {
		/* Vehículos guardados del comprador. */
		models: [],
		/* Id del comprador para el que se cargó `models` (null: todavía no se cargó). */
		loaded_for: null,
		/* Id del comprador para el que la API respondió `sin_cuenta`: se le esconde «Mis vehículos». */
		no_account_for: null,
		/* Vehículo del navegador que se le ofrece guardar después de iniciar sesión (o null). */
		offer: null,
		loading: false,
	},
	mutations: {
		set_models(state, value) {
			state.models = sort_vehicles(value)
		},
		set_loaded_for(state, value) {
			state.loaded_for = value
		},
		set_no_account_for(state, value) {
			state.no_account_for = value
		},
		set_offer(state, value) {
			state.offer = value
		},
		set_loading(state, value) {
			state.loading = !!value
		},
		/**
		 * Agrega un vehículo o reemplaza el que tiene el mismo id. Si quedó predeterminado, los
		 * otros dejan de serlo (lo mismo que hace el servidor).
		 *
		 * @param {object} state Estado del módulo.
		 * @param {object} vehicle Vehículo devuelto por la API.
		 */
		upsert(state, vehicle) {
			const list = state.models.filter(model => model.id !== vehicle.id)
			if (vehicle.is_default) {
				list.forEach(model => {
					model.is_default = false
				})
			}
			list.push(vehicle)
			state.models = sort_vehicles(list)
		},
		/* Vacía todo: cierre de sesión o cambio de comprador. */
		clear(state) {
			state.models = []
			state.loaded_for = null
			state.no_account_for = null
			state.offer = null
			state.loading = false
		},
	},
	actions: {
		/**
		 * Anota que la sesión no es de una cuenta si el error es `sin_cuenta` y lo devuelve tal cual.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @param {object} error Error de axios.
		 * @returns {Promise} Rechazada con el mismo error.
		 */
		note_error({ commit, rootState }, error) {
			const data = error && error.response && error.response.data ? error.response.data : {}
			if (data.codigo === 'sin_cuenta') {
				commit('set_no_account_for', rootState.auth.user ? rootState.auth.user.id : null)
			}
			return Promise.reject(error)
		},
		/**
		 * Trae los vehículos del comprador logueado.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @returns {Promise<Array>} Los vehículos guardados.
		 */
		fetch({ commit, dispatch, rootState }) {
			/* Comprador que pidió: si cambia antes de que llegue la respuesta, se descarta. */
			const user_id = rootState.auth.user ? rootState.auth.user.id : null
			const still_same_user = () => (rootState.auth.user ? rootState.auth.user.id : null) === user_id
			commit('set_loading', true)
			return axios.get('/api/buyer/vehicles')
			.then(res => {
				if (!still_same_user()) return []
				commit('set_loading', false)
				const models = res.data && Array.isArray(res.data.models) ? res.data.models : []
				commit('set_models', models)
				commit('set_loaded_for', user_id)
				return models
			})
			.catch(err => {
				if (!still_same_user()) return []
				commit('set_loading', false)
				commit('set_models', [])
				return dispatch('note_error', err)
			})
		},
		/**
		 * Guarda un vehículo nuevo en la cuenta.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @param {object} payload Cuerpo de E3 (ids o textos, año, alias, patente).
		 * @returns {Promise<object>} El vehículo guardado (con `id`).
		 */
		create({ commit, dispatch }, payload) {
			return axios.post('/api/buyer/vehicles', payload)
			.then(res => {
				commit('upsert', res.data.model)
				return res.data.model
			})
			.catch(err => dispatch('note_error', err))
		},
		/**
		 * Edita un vehículo guardado (alias y/o predeterminado).
		 *
		 * @param {object} context Contexto de Vuex.
		 * @param {object} data `{id, changes}`.
		 * @returns {Promise<object>} El vehículo actualizado.
		 */
		update({ commit, dispatch }, { id, changes }) {
			return axios.put('/api/buyer/vehicles/' + id, changes)
			.then(res => {
				commit('upsert', res.data.model)
				return res.data.model
			})
			.catch(err => dispatch('note_error', err))
		},
		/**
		 * Marca un vehículo como el predeterminado (el que entra solo al iniciar sesión).
		 *
		 * @param {object} context Contexto de Vuex.
		 * @param {number} id Vehículo guardado.
		 * @returns {Promise<object>}
		 */
		set_default({ dispatch }, id) {
			return dispatch('update', { id, changes: { is_default: true } })
		},
		/**
		 * Borra un vehículo. La respuesta trae la lista que queda (si era el predeterminado, el
		 * servidor eligió otro y la pantalla tiene que mostrar el mismo).
		 *
		 * @param {object} context Contexto de Vuex.
		 * @param {number} id Vehículo guardado.
		 * @returns {Promise}
		 */
		remove({ commit, dispatch }, id) {
			return axios.delete('/api/buyer/vehicles/' + id)
			.then(res => {
				if (res.data && Array.isArray(res.data.models)) {
					commit('set_models', res.data.models)
					return null
				}
				return dispatch('fetch')
			})
			.catch(err => dispatch('note_error', err))
		},
		/**
		 * Consulta una patente para el perfil (E2 con `scope: 'catalog'`). No guarda nada: el
		 * resultado se confirma o corrige en el formulario antes de guardarlo.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @param {string} plate Patente ingresada.
		 * @returns {Promise<object>} El vehículo `{brand_id|null, brand, model_id|null, model, version_id, version, year, plate, in_catalog}`.
		 */
		lookup_plate(context, plate) {
			return axios.post('/api/vehicle-compatibility/' + env('VUE_APP_COMMERCE_ID') + '/plate', { plate, scope: 'catalog' })
			.then(res => res.data.vehicle)
		},
		/**
		 * Después de iniciar sesión (o registrarse): trae los vehículos, aplica el predeterminado
		 * si se puede filtrar con él, y si el navegador tenía otro vehículo que no está entre los
		 * guardados lo deja como oferta. Sin la capacidad nueva no pide nada. Nunca rechaza: un
		 * error acá no puede trabar el inicio de sesión.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @returns {Promise}
		 */
		after_login({ commit, dispatch, rootGetters }) {
			if (!rootGetters['vehicle_compatibility/autoparts_enabled']) {
				return Promise.resolve()
			}
			/* Vehículo que el navegador ya tenía activo (copia: la selección puede cambiar abajo). */
			const previous = rootGetters['vehicle_compatibility/active_vehicle']
				? { ...rootGetters['vehicle_compatibility/active_vehicle'] }
				: null
			return dispatch('fetch')
			.then(models => {
				const default_filter = to_filter_vehicle(models.find(model => model.is_default))
				let applying = Promise.resolve()
				if (default_filter && !same_vehicle(previous, default_filter)) {
					applying = dispatch('vehicle_compatibility/select_vehicle', { vehicle: default_filter }, { root: true })
				}
				/* Se ofrece guardar el del navegador sólo si ningún guardado es el mismo. */
				if (previous && !models.some(model => same_vehicle(previous, model))) {
					commit('set_offer', previous)
				}
				return applying
			})
			.catch(err => {
				console.log(err)
			})
		},
		/**
		 * El comprador aceptó guardar el vehículo del navegador: se crea con sus ids (nunca viajan
		 * alias ni patente) y se limpia la oferta.
		 *
		 * @param {object} context Contexto de Vuex.
		 * @returns {Promise<object|null>} El vehículo guardado.
		 */
		accept_offer({ state, commit, dispatch }) {
			const offer = state.offer
			if (!offer) {
				return Promise.resolve(null)
			}
			const payload = { brand_id: offer.brand_id, model_id: offer.model_id, year: offer.year }
			if (offer.version_id) {
				payload.version_id = offer.version_id
			}
			return dispatch('create', payload)
			.then(model => {
				commit('set_offer', null)
				return model
			})
		},
		/**
		 * «No, gracias»: descarta la oferta sin pedir nada.
		 *
		 * @param {object} context Contexto de Vuex.
		 */
		dismiss_offer({ commit }) {
			commit('set_offer', null)
		},
	},
}
