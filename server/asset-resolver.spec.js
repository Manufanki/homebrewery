import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createAssetResolver, mergeMounts, parseMounts } from './asset-resolver.js';
import { createFileStorage, fileStorageRoutes } from './file-storage.js';
import api from './homebrew.api.js';

const write = (file, content = 'data')=>{
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
};
const quietLogger = ()=>({ warn: jest.fn() });

describe('Asset resolver', ()=>{
	let base;
	let root;
	let vault;
	let other;
	let logger;
	beforeEach(()=>{
		base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-assets-')));
		root = path.join(base, 'export');
		vault = path.join(base, 'assets');
		other = path.join(base, 'other');
		[root, vault, other].forEach((dir)=>fs.mkdirSync(dir));
		logger = quietLogger();
	});
	afterEach(()=>fs.rmSync(base, { recursive: true, force: true }));

	const resolver = (globalMounts = [])=>createAssetResolver({ root, globalMounts, logger });
	const mount = (prefix, dir)=>({ prefix, dir });

	it('prefers a file in the Markdown folder over a mount', ()=>{
		write(path.join(root, 'assets', 'a', 'b.png'), 'local');
		write(path.join(vault, 'a', 'b.png'), 'mounted');
		const hit = resolver([mount('assets', vault)]).resolveAsset('assets/a/b.png');
		expect(hit.file).toBe(path.join(root, 'assets', 'a', 'b.png'));
		expect(hit.mount).toBeNull();
	});

	it('finds mounted files after the first occurrence of the prefix', ()=>{
		write(path.join(vault, 'a', 'b.png'));
		const { resolveAsset } = resolver([mount('assets', vault)]);
		expect(resolveAsset('assets/a/b.png').file).toBe(path.join(vault, 'a', 'b.png'));
		expect(resolveAsset('export/x/assets/a/b.png').file).toBe(path.join(vault, 'a', 'b.png'));
		expect(resolveAsset('x/a/b.png')).toBeNull();
		expect(resolveAsset('assets/missing.png')).toBeNull();
	});

	it('uses the first mount that has the file', ()=>{
		write(path.join(other, 'a', 'shared.png'), 'other');
		write(path.join(vault, 'a', 'shared.png'), 'vault');
		write(path.join(vault, 'a', 'only-vault.png'));
		const { resolveAsset } = resolver([mount('assets', other), mount('assets', vault)]);
		expect(resolveAsset('assets/a/shared.png').file).toBe(path.join(other, 'a', 'shared.png'));
		expect(resolveAsset('assets/a/only-vault.png').file).toBe(path.join(vault, 'a', 'only-vault.png'));
	});

	it.each(['../assets/a/b.png', 'assets/../a/b.png', '/assets/a/b.png', 'C:/assets/a/b.png', 'assets\\a\\b.png', 'assets//b.png'])('rejects unsafe path %s', (name)=>{
		write(path.join(vault, 'a', 'b.png'));
		expect(()=>resolver([mount('assets', vault)]).resolveAsset(name)).toThrow('Invalid file path');
	});

	it.each(['assets/notes.md', 'assets/config.json', 'assets/script.js', 'assets/a'])('does not serve %s', (name)=>{
		write(path.join(vault, name.slice('assets/'.length)));
		write(path.join(root, name));
		expect(resolver([mount('assets', vault)]).resolveAsset(name)).toBeNull();
	});

	it('does not follow symbolic links inside a mount', ()=>{
		write(path.join(other, 'secret.png'));
		write(path.join(other, 'folder', 'secret.png'));
		fs.symlinkSync(path.join(other, 'secret.png'), path.join(vault, 'link.png'));
		fs.symlinkSync(path.join(other, 'folder'), path.join(vault, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
		const { resolveAsset } = resolver([mount('assets', vault)]);
		expect(resolveAsset('assets/link.png')).toBeNull();
		expect(resolveAsset('assets/linked/secret.png')).toBeNull();
	});

	it('reads folder mounts from .homebrewery.json and re-reads it when it changes', ()=>{
		write(path.join(vault, 'map.png'));
		write(path.join(other, 'map.png'));
		const config = path.join(root, '.homebrewery.json');
		const { resolveAsset } = resolver([mount('assets', other)]);
		expect(resolveAsset('assets/map.png').file).toBe(path.join(other, 'map.png'));

		write(config, JSON.stringify({ mounts: [mount('assets', '../assets')] })); // relative to the config file
		expect(resolveAsset('assets/map.png').file).toBe(path.join(vault, 'map.png'));

		write(config, JSON.stringify({ mounts: [mount('pics', vault)] }));
		fs.utimesSync(config, new Date(), new Date(Date.now() + 5000));
		expect(resolveAsset('assets/map.png').file).toBe(path.join(other, 'map.png'));
		expect(resolveAsset('pics/map.png').file).toBe(path.join(vault, 'map.png'));
		expect(logger.warn).not.toHaveBeenCalled();
	});

	it('only warns about a missing or broken .homebrewery.json', ()=>{
		write(path.join(other, 'map.png'));
		const { resolveAsset } = resolver([mount('assets', other)]);
		expect(resolveAsset('assets/map.png').file).toBe(path.join(other, 'map.png'));
		expect(logger.warn).not.toHaveBeenCalled();
		write(path.join(root, '.homebrewery.json'), '{ "mounts": [ broken');
		expect(resolveAsset('assets/map.png').file).toBe(path.join(other, 'map.png'));
		expect(resolveAsset('assets/map.png').file).toBe(path.join(other, 'map.png'));
		expect(logger.warn).toHaveBeenCalledTimes(1);
		expect(logger.warn.mock.calls[0][0]).toMatch(/not valid JSON/);
	});

	it('skips invalid mount entries with a warning', ()=>{
		const mounts = parseMounts([
			null, 'assets', { prefix: 'a/b', dir: vault }, { prefix: '..', dir: vault }, { prefix: '', dir: vault },
			{ prefix: 'assets' }, { prefix: 'assets', dir: 42 }, { prefix: 'assets', dir: vault },
		], { logger });
		expect(mounts).toEqual([{ prefix: 'assets', dir: vault, source: 'mounts' }]);
		expect(logger.warn).toHaveBeenCalledTimes(7);
		expect(parseMounts('not json', { logger })).toEqual([]);
		expect(parseMounts({ prefix: 'assets', dir: vault }, { logger })).toEqual([]);
		expect(parseMounts(JSON.stringify([mount('assets', vault)]), { logger })).toHaveLength(1);
	});

	it('lets folder mounts replace global mounts with the same prefix', ()=>{
		const merged = mergeMounts([mount('a', '1'), mount('b', '2'), mount('c', '3')], [mount('d', '4'), mount('b', '5')]);
		expect(merged).toEqual([mount('a', '1'), mount('b', '5'), mount('c', '3'), mount('d', '4')]);
	});
});

describe('Asset mounts in file mode routes', ()=>{
	let base;
	let root;
	let vault;
	let store;
	let app;
	beforeEach(()=>{
		base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hb-asset-routes-')));
		root = path.join(base, 'export');
		vault = path.join(base, 'assets');
		fs.mkdirSync(root);
		fs.mkdirSync(vault);
		store = createFileStorage(root, api.mergeBrewText, undefined, { logger: quietLogger() });
		app = express();
		app.use(express.json());
		app.use(fileStorageRoutes(store, { themeHandler: (req, res)=>res.json({}), defaultMetaTags: {} }));
		app.use((req, res)=>res.json({ assetBase: req.assetBase }));
		app.use((error, req, res, next)=>res.status(error.status || 500).json({ message: error.message }));
	});
	afterEach(()=>fs.rmSync(base, { recursive: true, force: true }));

	it('serves mounted assets without caching and 404s when nothing matches', async ()=>{
		write(path.join(vault, 'rohan', 'map.png'), 'map');
		write(path.join(root, '.homebrewery.json'), JSON.stringify({ mounts: [{ prefix: 'assets', dir: vault }] }));
		const response = await request(app).get('/files/content/travel/assets/rohan/map.png').expect(200).expect('Cache-Control', 'no-store');
		expect(response.body.toString()).toBe('map');
		await request(app).get('/files/content/travel/assets/rohan/missing.png').expect(404);
		await request(app).get('/files/content/assets/rohan/../../secret.png').expect(400);
		await request(app).get('/files/content/assets/..%2F..%2Fsecret.png').expect(400);
		expect(store.list()).toEqual([]);
	});

	it('applies per-brew mounts from the metadata block before folder mounts', async ()=>{
		const brewAssets = path.join(base, 'brew-assets');
		write(path.join(brewAssets, 'map.png'), 'brew');
		write(path.join(vault, 'map.png'), 'folder');
		write(path.join(vault, 'other.png'), 'folder-only');
		write(path.join(root, '.homebrewery.json'), JSON.stringify({ mounts: [{ prefix: 'assets', dir: vault }] }));
		write(path.join(root, 'travel', 'rohan.md'), '```metadata\ntitle: Rohan\nmounts:\n  - prefix: assets\n    dir: ../../brew-assets\n```\n\n# Rohan\n');
		write(path.join(root, 'plain.md'), '# Plain\n');
		const [plain, brew] = store.list();

		const page = await request(app).get(`/edit/${brew.editId}`).expect(200);
		expect(page.body.assetBase).toBe(`/files/brew/${brew.editId}/travel/`);
		expect((await request(app).get(`/edit/${plain.editId}`)).body.assetBase).toBe('/files/content/');

		expect((await request(app).get(`/files/brew/${brew.editId}/travel/assets/map.png`).expect(200)).body.toString()).toBe('brew');
		expect((await request(app).get(`/files/brew/${brew.editId}/travel/assets/other.png`).expect(200)).body.toString()).toBe('folder-only');
		expect((await request(app).get('/files/content/travel/assets/map.png').expect(200)).body.toString()).toBe('folder');
		expect((await request(app).get(`/files/brew/${plain.editId}/assets/map.png`).expect(200)).body.toString()).toBe('folder');
	});

	it('keeps per-brew mounts when the brew is saved', ()=>{
		write(path.join(root, 'brew.md'), '```metadata\ntitle: Brew\nmounts:\n  - prefix: assets\n    dir: ../assets\n```\n\n# Brew\n');
		const [{ editId }] = store.list();
		const brew = store.read(editId);
		expect(brew.mounts).toEqual([{ prefix: 'assets', dir: '../assets' }]);
		const saved = store.save('brew.md', { ...brew, text: '# Changed\n' });
		expect(saved.mounts).toEqual([{ prefix: 'assets', dir: '../assets' }]);
		expect(saved.text).toBe('# Changed\n');
	});
});
