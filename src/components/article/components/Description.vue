<template>
	<div 
	v-if="show"
	class="descriptions m-b-15">
		<div
		class="card">
			<h5
			class="header">
				Descripcion
			</h5>
			<!--
				HTML nuevo del canal: ya viene sanitizado por empresa-api (nunca texto plano sin escapar).
				El tamaño configurado va en el contenedor y los estilos del editor en `.description-html`.
			-->
			<div
			v-if="descripcion_a_mostrar.html"
			class="body description">
				<div
				class="description-html"
				:style="description_content_style"
				v-html="descripcion_a_mostrar.html"></div>
			</div>
			<div
			v-for="(description, index) in descripcion_a_mostrar.estructuradas"
			:key="description.id ? 'description-'+description.id : 'description-index-'+index"
			class="body description">
				<p
				class="title">
					{{ description.title }}
				</p>
				<p
				:style="description_content_style"
				v-html="descripcionConSaltos(description.content)"></p>
			</div>
			<!--
				Respaldo: el texto suelto del articulo se muestra SOLO si no hay descripciones
				con titulo (el helper devuelve '' si las hay).
			-->
			<div
			v-if="descripcion_a_mostrar.texto"
			class="body description">
				<p
				:style="description_content_style"
				v-html="descripcionConSaltos(descripcion_a_mostrar.texto)"></p>
			</div>
		</div>
	</div>
</template>
<script>
import { descripciones_a_mostrar, tiene_descripcion } from '@/helpers/descripcion_articulo'

export default {
	computed: {
		/**
		 * Articulo activo mostrado en el detalle.
		 *
		 * @returns {Object}
		 */
		article() {
			return this.$store.state.articles.article_to_show
		},
		/**
		 * Que se muestra: las descripciones con titulo o, si no hay ninguna, el texto suelto.
		 * La regla vive en `helpers/descripcion_articulo.js`, compartida con el resumen
		 * recortado y con la ficha.
		 *
		 * @returns {{estructuradas: Array, texto: string}}
		 */
		descripcion_a_mostrar() {
			return descripciones_a_mostrar(this.article)
		},
		/**
		 * Define si existe contenido de descripcion para renderizar el bloque.
		 *
		 * @returns {boolean}
		 */
		show() {
			return tiene_descripcion(this.article)
		},
		/**
		 * Estilo inline para aplicar el tamaño de fuente configurado.
		 *
		 * @returns {Object}
		 */
		description_content_style() {
			/* Configuracion online para no repetir accesos anidados en el template. */
			let online_configuration = this.$store.state.commerce.commerce
				? this.$store.state.commerce.commerce.online_configuration
				: null
			/* Valor crudo para convertirlo a número y validar rango permitido. */
			let raw_font_size = online_configuration
				? Number(online_configuration.article_description_font_size)
				: null
			/* Fallback seguro para mantener compatibilidad con configuraciones previas. */
			let font_size = raw_font_size && raw_font_size >= 10 && raw_font_size <= 60
				? raw_font_size
				: 16
			return {
				fontSize: font_size + 'px',
			}
		}
	},
	methods: {
		descripcionConSaltos(text) {
			/* Una descripcion con titulo puede venir sin contenido: no debe romper el render. */
			return String(text || '').replace(/\n/g, '<br>');
		}
	}
}
</script>
<style lang="sass">
.descriptions
	background: #FFF
	border-radius: 10px
	border: 2px solid #DDDDDD
	.title 
		font-size: 1.2em
		font-weight: bold 
		margin: 10px 0
		text-align: left
	.description-html
		text-align: left
		overflow-wrap: break-word
		line-height: 1.5
		p
			margin: 0 0 .75em 0
		h1, h2, h3, h4
			font-weight: bold
			line-height: 1.25
			margin: .9em 0 .4em 0
		h1
			font-size: 1.6em
		h2
			font-size: 1.35em
		h3
			font-size: 1.15em
		h4
			font-size: 1em
		ul, ol
			margin: 0 0 .75em 0
			padding-left: 1.5em
		ul
			list-style: disc
		ol
			list-style: decimal
		blockquote
			margin: 0 0 .75em 0
			padding-left: 1em
			border-left: 4px solid #DDDDDD
		a
			color: var(--secondary-color)
			text-decoration: underline
		img
			max-width: 100%
			height: auto
		table
			max-width: 100%
			border-collapse: collapse
		td, th
			border: 1px solid #DDDDDD
			padding: 4px 8px
		.ql-align-center
			text-align: center
		.ql-align-right
			text-align: right
		.ql-align-justify
			text-align: justify
		.ql-size-small
			font-size: .75em
		.ql-size-large
			font-size: 1.5em
		.ql-size-huge
			font-size: 2.5em
		.ql-indent-1
			padding-left: 3em
		.ql-indent-2
			padding-left: 6em
</style>