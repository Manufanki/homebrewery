import { ViewPlugin } from '@codemirror/view';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

export async function readDroppedImage(file, signal) {
	if(!IMAGE_TYPES.has(file.type) || file.size > MAX_IMAGE_SIZE) {
		throw new Error('Choose a PNG, JPEG, GIF, or WebP image (up to 10 MB).');
	}
	if(global.config?.fileMode) {
		const response = await fetch('/api/images', {
			method: 'POST', headers: { 'Content-Type': file.type }, body: file, signal,
		});
		const result = await response.json();
		if(!response.ok) throw new Error(result.message || 'Image upload failed.');
		return result.url;
	}
	return new Promise((resolve, reject)=>{
		const reader = new FileReader();
		reader.onload = ()=>resolve(reader.result);
		reader.onerror = ()=>reject(new Error('Could not read the image.'));
		reader.readAsDataURL(file);
	});
}

export const imageDrop = ViewPlugin.fromClass(class {
	constructor(view) {
		this.view = view;
		this.pending = new Set();
	}
	update(update) {
		for (const drop of this.pending) drop.position = update.changes.mapPos(drop.position, 1);
	}
	destroy() {
		for (const drop of this.pending) drop.controller.abort();
		this.pending.clear();
	}
	drop(event) {
		const files = [...(event.dataTransfer?.files || [])];
		if(!files.length) return false;
		event.preventDefault();
		const drop = {
			position: this.view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? this.view.state.selection.main.head,
			controller: new AbortController(),
		};
		this.pending.add(drop);
		this.insertImages(files, drop);
		return true;
	}
	async insertImages(files, drop) {
		try {
			const images = await Promise.all(files.map(async (file)=>{
				const url = await readDroppedImage(file, drop.controller.signal);
				const label = file.name.replace(/\.[^.]+$/, '').replace(/[\[\]\\\r\n]/g, ' ');
				return `![${label}](${url})`;
			}));
			if(drop.controller.signal.aborted) return;
			const insert = `\n\n${images.join('\n\n')}\n\n`;
			this.view.dispatch({ changes: { from: drop.position, insert }, selection: { anchor: drop.position + insert.length } });
			this.view.focus();
		} catch (error) {
			if(!drop.controller.signal.aborted) window.alert(error.message);
		} finally {
			this.pending.delete(drop);
		}
	}
}, { eventHandlers: { drop(event) { return this.drop(event); } } });