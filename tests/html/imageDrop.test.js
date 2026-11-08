import globalJsdom from 'jsdom-global';
import { imageDrop, readDroppedImage } from '../../client/components/codeEditor/extensions/imageDrop.js';

describe('image drops', ()=>{
	let cleanupDOM;
	let previousConfig;
	let previousFetch;
	beforeEach(()=>{
		cleanupDOM = globalJsdom();
		previousConfig = global.config;
		previousFetch = global.fetch;
		global.config = { fileMode: true };
		global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async ()=>({ url: '/files/content/assets/dropped/test.png' }) });
	});
	afterEach(()=>{
		global.config = previousConfig;
		global.fetch = previousFetch;
		cleanupDOM();
	});
	it('inserts at drop coordinates rather than the cursor and tracks subsequent edits', async ()=>{
		const view = { posAtCoords: jest.fn(()=>5), state: { selection: { main: { head: 0 } } }, dispatch: jest.fn(), focus: jest.fn() };
		const plugin = imageDrop.create(view);
		const file = new File(['image'], 'map.png', { type: 'image/png' });
		const event = { clientX: 12, clientY: 34, dataTransfer: { files: [file] }, preventDefault: jest.fn() };
		expect(plugin.drop(event)).toBe(true);
		plugin.update({ changes: { mapPos: (position)=>position + 3 } });
		await new Promise((resolve)=>setTimeout(resolve, 0));
		expect(view.posAtCoords).toHaveBeenCalledWith({ x: 12, y: 34 });
		expect(view.dispatch.mock.calls[0][0].changes).toEqual({ from: 8, insert: '\n\n![map](/files/content/assets/dropped/test.png)\n\n' });
		expect(event.preventDefault).toHaveBeenCalled();
	});
	it('does not insert into a destroyed editor', async ()=>{
		const view = { posAtCoords: ()=>0, state: { selection: { main: { head: 0 } } }, dispatch: jest.fn() };
		const plugin = imageDrop.create(view);
		plugin.drop({ dataTransfer: { files: [new File(['image'], 'map.png', { type: 'image/png' })] }, preventDefault: ()=>{} });
		plugin.destroy();
		await new Promise((resolve)=>setTimeout(resolve, 0));
		expect(view.dispatch).not.toHaveBeenCalled();
	});
	it('leaves ordinary text drops to CodeMirror', ()=>{
		const plugin = imageDrop.create({});
		expect(plugin.drop({ dataTransfer: { files: [] } })).toBe(false);
	});
	it('rejects oversized and unsupported files without uploading', async ()=>{
		await expect(readDroppedImage({ type: 'image/png', size: 11 * 1024 * 1024 })).rejects.toThrow('10 MB');
		await expect(readDroppedImage({ type: 'text/plain', size: 1 })).rejects.toThrow('PNG');
		expect(global.fetch).not.toHaveBeenCalled();
	});
});