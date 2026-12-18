<template>
	<legal-document slug="politica-de-privacidad"></legal-document>
</template>

<script>
/**
 * Vista fina: el texto lo arma tienda-api con los datos del comercio y lo dibuja LegalDocument.
 */
export default {
	components: {
		LegalDocument: () => import('@/components/common/LegalDocument'),
	},
}
</script>
