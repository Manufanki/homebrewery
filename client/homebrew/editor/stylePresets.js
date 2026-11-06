export const STYLE_PRESETS_KEY = 'HB_style_presets_v1';

export function styleId(name) {
	const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
	if(!id) throw new Error('Enter a style name containing letters or numbers.');
	return id;
}

export async function styleRequest(id, payload) {
	const response = await fetch(`/api/style-templates${id ? `/${encodeURIComponent(id)}` : ''}`, payload ? {
		method : 'PUT', headers : { 'Content-Type': 'application/json' }, body : JSON.stringify(payload)
	} : undefined);
	const result = await response.json();
	if(!response.ok) throw new Error(result.message || 'Shared style templates are unavailable.');
	return result;
}

export function readStylePresets(storage) {
	const presets = JSON.parse(storage.getItem(STYLE_PRESETS_KEY) || '[]');
	if(!Array.isArray(presets)) throw new Error('Saved styles are not a list.');
	return presets.filter((preset)=>preset && typeof preset.name === 'string' && preset.name.trim() && typeof preset.css === 'string');
}
