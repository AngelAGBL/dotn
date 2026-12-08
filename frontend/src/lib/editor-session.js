/**
 * El proveedor futuro debe entregar el documento Yjs ya inicializado y una función
 * de limpieza. La carga inicial y el estado de guardado pertenecen al proveedor.
 * @template T
 * @param {(() => {doc: T, destroy: () => void}) | null} provider
 * @returns {{doc: T, destroy: () => void} | null}
 */
export function openEditorSession(provider) {
	if (!provider) return null;
	const session = provider();
	let closed = false;
	return {
		doc: session.doc,
		destroy() {
			if (closed) return;
			closed = true;
			session.destroy();
		}
	};
}
