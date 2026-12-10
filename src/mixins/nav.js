import VueScreenSize from 'vue-screen-size'
import app from '@/mixins/app'
export default {
	mixins: [VueScreenSize.VueScreenSizeMixin, app],
	computed: {
		isSearchView() {
			return this.$route.name == 'Search'
		},
		current_page() {
			return this.$route.name
		},
		messages_not_read() {
			return this.$store.state.messages.messages_not_read
		},
		/**
		 * «Mis vehículos» en el menú del comprador (escritorio y teléfono): sólo con la capacidad de
		 * autopartes y una sesión de cuenta (la ficha del checkout de invitado responde `sin_cuenta`).
		 *
		 * @returns {boolean}
		 */
		vehicles_enabled() {
			return !!this.$store.getters['vehicle_compatibility/autoparts_enabled']
				&& !(this.user && this.$store.state.buyer_vehicles.no_account_for === this.user.id)
		},
		user_name() {
			if (this.user.name.indexOf(' ') != -1) {
				return this.user.name.substring(0, this.user.name.indexOf(' '))
			}
			return this.user.name
		},
	},
	methods: {
		toLogin() {
			this.$cookies.set('redirect_to', 'Home')
			this.$router.push({name: 'Login'})
		},
		/**
		 * Clases de ícono (Bootstrap Icons) según la ruta activa: variante “rellena” si la página coincide, outline si no.
		 *
		 * @param {string} page_name Nombre de ruta Vue (p. ej. 'Cart', 'Home').
		 * @param {string} icon Clave interna (p. ej. 'shopping-cart', 'home').
		 * @returns {string} Clases `bi bi-...` para usar en `<i>`.
		 */
		getIconActive(page_name, icon) {
			const filled_vs_outline = {
				'home': ['bi-house-fill', 'bi-house'],
				'heart': ['bi-heart-fill', 'bi-heart'],
				'bag': ['bi-bag-fill', 'bi-bag'],
				'comment': ['bi-chat-dots-fill', 'bi-chat-dots'],
				'user': ['bi-person-fill', 'bi-person'],
				'shopping-cart': ['bi-cart3-fill', 'bi-cart3'],
				'send': ['bi-send-fill', 'bi-send'],
			}
			const pair = filled_vs_outline[icon]
			if (!pair) {
				return 'bi bi-question-circle'
			}
			const idx = this.active(page_name) !== '' ? 0 : 1
			return 'bi ' + pair[idx]
		},
		active(page_name) {
			return page_name == this.current_page ? 'active-link' : ''
		},
		home() {
			// this.$store.commit('categories/setIndexAsSelectedCategory')
			this.$store.commit('auth/setMobileSidebarVisibility', false)
			
			this.$store.commit('categories/setIsFromSearch', false)
			this.$store.commit('categories/setSelectedCepa', null)
			this.$store.commit('categories/setSelectedBodega', null)
			this.$store.commit('categories/setSelectedCategory', null)
			this.$store.commit('categories/setSelectedSubCategory', null)
			this.$store.dispatch('categories/getIndex')


			if (this.$route.params.category != 'ultimos-ingresados') {
				this.$router.push({name: 'Home', params: {category: 'ultimos-ingresados'}})
			}
			this.$scrollToTop()
			this.setTitle(this.commerce.name)
		},
		toRegister() {
			this.$router.push({name: 'Register', params: {view: 'formulario'}})
			this.$scrollToTop()
		},
		toCart() {
			if (this.$route.name == 'Cart') {
				if (this.flag_activo(this.commerce.online_configuration.register_to_buy)) {
					console.log('se llamo getLastCart desde toCart')
					this.$store.dispatch('cart/getLastCart')
				}
			} else {
				if (!this.checkCartPaymentStatus()) {
					if (this.cant_cart_items > 0) {
						// Al ENTRAR al carrito desde otra ruta se recarga tambien (sin esperar la
						// respuesta ni bloquear la navegacion), para que el comprador vea el
						// ajuste de stock hecho por el sistema mientras estaba fuera.
						if (this.flag_activo(this.commerce.online_configuration.register_to_buy)) {
							this.$store.dispatch('cart/getLastCart')
						}
						this.$router.push({name: 'Cart'})
						this.$scrollToTop()
					} else {
						this.$toast.warning('Tu carrito esta vacio')
					}
				}
			}
		},
		toMessages() {
			if (this.$route.name != 'Messages') {
				this.$router.push({name: 'Messages'})
				this.$store.dispatch('messages/setMessagesRead')
				this.$store.commit('messages/setMessagesRead')
				this.$store.commit('messages/setMessagesNotRead')
			}
		},
		questions() {
			if (this.$route.path == '/preguntas') {
				this.$store.dispatch('questions/getQuestions')
			} else {
				this.$router.push({name: 'Questions'})
				if (this.$store.state.questions.questions.length == 0) {
					this.$store.dispatch('questions/getQuestions')
				}
			}
		},
		favorites() {
			if (this.$route.name == 'Favorites') {
				this.$store.dispatch('favorites/getFavorites')
			} else {
				this.$router.push({name: 'Favorites'})
				if (this.$store.state.favorites.favorites.length == 0) {
					this.$store.dispatch('favorites/getFavorites')
				}
			}
		},
		toOrders() {
			if (this.$route.name == 'Orders') {
				this.$store.dispatch('orders/getOrders')
			} else {
				this.$router.push({name: 'Orders'})
				if (this.$store.state.orders.orders.length == 0) {
					this.$store.dispatch('orders/getOrders')
				}
			}
		},
		/**
		 * Lleva a «Mi cuenta» y abre «Mis vehículos» (Configuration.vue lee `?abrir=mis-vehiculos`).
		 */
		toMyVehicles() {
			this.$router.push({name: 'Configuration', query: {abrir: 'mis-vehiculos'}}).catch(() => {})
		},
		toCuentaCorriente() {
			if (this.$route.name != 'CuentaCorriente') {
				this.$router.push({name: 'CuentaCorriente'})
			}
		}
	}
}